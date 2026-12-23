/**
 * How every {@link BiblioLookup} exchange (one request, its redirects and
 * its body) runs: bounded by a timeout, paced by the source's
 * {@link LookupLimit} and repeated as {@link LookupRetry} allows.
 *
 * @copyright Thomas Foster
 * @module effect-bib/sources/exchange
 * @since 0.5.0
 */

import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { constTrue, identity } from "effect/Function";
import * as HashMap from "effect/HashMap";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import { Headers, HttpClient, type HttpClientResponse } from "effect/http";
import {
  type LookupError,
  LookupFailed,
  type LookupFailureReason,
  LookupSource,
  StatusReason,
  TimeoutReason,
} from "./errors.ts";

/**
 * How fast one source may be asked. Every request counts, retries and the
 * follow-up requests of one lookup included; the redirects of one request
 * do not count again. A request over the limit waits its turn, and that
 * wait is not part of its ten-second timeout.
 *
 * @since 0.5.0
 */
export interface LookupLimit {
  /** The most requests in flight at once (at least 1); unlimited when absent. */
  readonly concurrency?: number;
  /** The most requests started in any `interval`, e.g. `{ requests: 1, interval: "3 seconds" }`. */
  readonly rate?: { readonly requests: number; readonly interval: Duration.Input };
}

/**
 * How a transient failure is retried: `Transport`, `Timeout`, and `Status`
 * 408, 429, 500, 502, 503 or 504. Any other failure is permanent and never
 * retried.
 *
 * @since 0.5.0
 */
export interface LookupRetry {
  /** The most retries after the first attempt. Default 3. */
  readonly times?: number;
  /** The wait before the first retry, doubled (and jittered) for each one after. Default 500 milliseconds. */
  readonly baseDelay?: Duration.Input;
  /**
   * The longest wait before a retry. A `Retry-After` within it is honoured;
   * a longer one fails at once, with the wait in `StatusReason.retryAfter`.
   * Default 30 seconds.
   */
  readonly maxDelay?: Duration.Input;
}

/**
 * The time allowed for one exchange, every redirect and the body read
 * included.
 */
const EXCHANGE_TIMEOUT = "10 seconds";

/** Runs an effect in its turn. */
type Pace = <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;

/**
 * The limits and retry policy a {@link BiblioLookup} runs its exchanges under.
 *
 * @since 0.5.0
 */
export interface ExchangePolicy {
  readonly paces: HashMap.HashMap<LookupSource, Pace>;
  readonly retry: Option.Option<LookupRetry>;
}

/**
 * The policy in force. By default nothing is limited or retried, which is
 * what a per-source function called outside the service gets.
 *
 * @since 0.5.0
 */
export const CurrentExchangePolicy = Context.Reference<ExchangePolicy>(
  "@thomasfosterau/effect-bib/sources/CurrentExchangePolicy",
  { defaultValue: () => ({ paces: HashMap.empty(), retry: Option.none() }) },
);

/** A count from the caller's options as a whole number of at least 1, so a limit can never block for good. */
const atLeastOne = (count: number): number => (count >= 1 ? Math.floor(count) : 1);

/**
 * Waits until fewer than `requests` starts fall in the last `interval`, then
 * records this one. The turnstile is held while waiting, so callers start in
 * the order they came, and one interrupted while waiting records nothing.
 */
const makeRate = Effect.fnUntraced(function* (requests: number, interval: Duration.Duration) {
  const turnstile = yield* Semaphore.make(1);
  // The latest starts, oldest first, never more than `requests` of them.
  const starts = yield* Ref.make<readonly number[]>([]);
  const window = Duration.toMillis(interval);
  const takeTurn = turnstile.withPermit(
    Effect.gen(function* () {
      const recent = yield* Ref.get(starts);
      const oldest = Arr.head(recent);
      if (recent.length >= requests && Option.isSome(oldest)) {
        const now = yield* Clock.currentTimeMillis;
        // At most one window, even if the clock has been set back.
        yield* Effect.sleep(Math.min(Math.max(oldest.value + window - now, 0), window));
      }
      const started = yield* Clock.currentTimeMillis;
      yield* Ref.set(starts, Arr.takeRight(Arr.append(recent, started), requests));
    }),
  );
  return { takeTurn };
});

/** The {@link Pace} of one source's limit. */
const makePace = Effect.fnUntraced(function* (limit: LookupLimit) {
  const slots = yield* Effect.transposeOption(
    Option.map(Option.fromUndefinedOr(limit.concurrency), (count) =>
      Semaphore.make(atLeastOne(count)),
    ),
  );
  const rate = yield* Effect.transposeOption(
    Option.map(Option.fromUndefinedOr(limit.rate), ({ requests, interval }) =>
      makeRate(atLeastOne(requests), Duration.fromInputUnsafe(interval)),
    ),
  );
  const pace: Pace = (self) => {
    const started = Option.isSome(rate) ? Effect.andThen(rate.value.takeTurn, self) : self;
    return Option.isSome(slots) ? slots.value.withPermit(started) : started;
  };
  return pace;
});

/**
 * Builds the {@link ExchangePolicy} for a layer's options. The limits'
 * state lives as long as the policy, so every lookup of one layer shares it.
 *
 * @since 0.5.0
 */
export const exchangePolicyOf = Effect.fnUntraced(function* (options: {
  readonly limits: Partial<Record<LookupSource, LookupLimit>>;
  readonly retry: Option.Option<LookupRetry>;
}) {
  const paces = HashMap.fromIterable(
    yield* Effect.forEach(
      LookupSource.literals,
      (source) =>
        Effect.map(makePace(options.limits[source] ?? {}), (pace) => [source, pace] as const),
      { concurrency: 1 },
    ),
  );
  const policy: ExchangePolicy = {
    paces,
    retry: options.retry,
  };
  return policy;
});

const TRANSIENT_REASONS: readonly LookupFailureReason["_tag"][] = ["Transport", "Timeout"];

/** The statuses worth asking again about, as `HttpClient.retryTransient` has them. */
const TRANSIENT_STATUSES: readonly number[] = [408, 429, 500, 502, 503, 504];

/** The wait an upstream asked for in a `Retry-After` header; none for any other failure. */
const requestedWait = (error: LookupError): Option.Option<Duration.Duration> =>
  Match.value(error).pipe(
    Match.when(
      { _tag: "LookupFailed", reason: { _tag: "Status" } },
      ({ reason }) => reason.retryAfter,
    ),
    Match.orElse(() => Option.none()),
  );

const isTransient = (error: LookupError): boolean =>
  Match.value(error).pipe(
    Match.when({ _tag: "LookupFailed", reason: { _tag: "Status" } }, ({ reason }) =>
      Arr.contains(TRANSIENT_STATUSES, reason.status),
    ),
    Match.when({ _tag: "LookupFailed" }, ({ reason }) =>
      Arr.contains(TRANSIENT_REASONS, reason._tag),
    ),
    Match.orElse(() => false),
  );

/** Repeats a transiently failing exchange with exponential, jittered backoff, never sooner than `Retry-After`. */
const retrying = <A, E extends LookupError, R>(
  attempt: Effect.Effect<A, E, R>,
  options: LookupRetry,
): Effect.Effect<A, E, R> => {
  const maxDelay = Duration.fromInputUnsafe(options.maxDelay ?? "30 seconds");
  return Effect.retry(attempt, {
    times: options.times ?? 3,
    while: (error) =>
      isTransient(error) &&
      Option.getOrElse(requestedWait(error), () => Duration.zero).pipe(
        Duration.isLessThanOrEqualTo(maxDelay),
      ),
    schedule: Schedule.exponential(options.baseDelay ?? "500 millis").pipe(
      Schedule.setInputType<LookupError>(),
      Schedule.jittered,
      Schedule.modifyDelay(({ input, duration }) =>
        Effect.succeed(
          Duration.min(
            maxDelay,
            Duration.max(
              duration,
              Option.getOrElse(requestedWait(input), () => Duration.zero),
            ),
          ),
        ),
      ),
    ),
  });
};

/**
 * Runs one exchange under the policy in force: each attempt waits its turn,
 * then has {@link EXCHANGE_TIMEOUT} to finish.
 *
 * Each attempt is a `BiblioLookup.request` span naming only the source.
 * `HttpClient`'s own spans are off inside it, because they record the
 * request URL, which holds the search text and, for OpenAlex, the caller's
 * contact address.
 *
 * @since 0.5.0
 */
export const runExchange = <A, E extends LookupError, R>(
  exchange: Effect.Effect<A, E, R>,
  source: LookupSource,
): Effect.Effect<A, E | LookupFailed, R> =>
  Effect.flatMap(Effect.service(CurrentExchangePolicy), (policy) => {
    const attempt = exchange.pipe(
      Effect.timeoutOrElse({
        duration: EXCHANGE_TIMEOUT,
        orElse: () =>
          Effect.fail(
            new LookupFailed({ source, reason: new TimeoutReason(), description: "timed out" }),
          ),
      }),
      Effect.provideService(HttpClient.TracerDisabledWhen, constTrue),
      Effect.withSpan("BiblioLookup.request", {
        kind: "client",
        attributes: { "biblio.source": source },
      }),
      Option.getOrElse(HashMap.get(policy.paces, source), (): Pace => identity),
    );
    return Option.match(policy.retry, {
      onNone: () => attempt,
      onSome: (options) => retrying(attempt, options),
    });
  });

/** The only `Retry-After` date form senders may generate (RFC 9110's IMF-fixdate). */
const HTTP_DATE = /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/** A `Retry-After` value, seconds or a date, as the wait from `now`; none when it is neither. */
const parseRetryAfter = (value: string, now: number): Option.Option<Duration.Duration> => {
  if (/^\d+$/.test(value)) return Option.some(Duration.seconds(Number(value)));
  if (!HTTP_DATE.test(value)) return Option.none();
  return Option.map(DateTime.make(value), (until) =>
    Duration.millis(Math.max(DateTime.toEpochMillis(until) - now, 0)),
  );
};

/**
 * Fails for a status that is neither a success nor a "not found", keeping how long it asked callers to wait.
 *
 * @since 0.5.0
 */
export const failWithStatus = (
  response: HttpClientResponse.HttpClientResponse,
  source: LookupSource,
): Effect.Effect<never, LookupFailed> =>
  Effect.flatMap(Clock.currentTimeMillis, (now) =>
    Effect.fail(
      new LookupFailed({
        source,
        reason: new StatusReason({
          status: response.status,
          retryAfter: Option.flatMap(Headers.get(response.headers, "retry-after"), (value) =>
            parseRetryAfter(value.trim(), now),
          ),
        }),
        description: `upstream returned HTTP ${response.status}`,
      }),
    ),
  );
