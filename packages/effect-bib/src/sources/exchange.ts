/**
 * How every {@link BiblioLookup} exchange (one request, its redirects and
 * its body) runs: bounded by a timeout, paced by the source's
 * {@link LookupLimit} and repeated as {@link LookupRetry} allows.
 *
 * @copyright Thomas Foster
 * @module effect-bib/sources/exchange
 * @since 0.5.0
 */

import * as Array from "effect/Array";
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

/**
 * What a request asks for: one record, or a page of them. Crossref limits
 * the two separately.
 *
 * @since 0.6.0
 */
export type RequestKind = "single" | "list";

/** A {@link LookupLimit}'s `rate`. */
type LookupRate = NonNullable<LookupLimit["rate"]>;

/**
 * The limits a service publishes, applied unless the caller names the source.
 *
 * @since 0.6.0
 */
export interface PublishedLimit extends LookupLimit {
  /** The rate for `list` requests, counted apart from `rate`; they share it when absent. */
  readonly listRate?: LookupRate;
  /** Whether the service's `x-rate-limit-*` response headers may slow a rate down. */
  readonly followsHeaders?: boolean;
}

/** Runs an effect in its turn. */
type Pace = <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;

/** How one kind of request to one source is paced. */
interface Lane {
  readonly pace: Pace;
  /** Takes in the rate a response's headers state. */
  readonly observe: (headers: Headers.Headers) => Effect.Effect<void>;
}

/**
 * The limits and retry policy a {@link BiblioLookup} runs its exchanges under.
 *
 * @since 0.5.0
 */
export interface ExchangePolicy {
  readonly lanes: HashMap.HashMap<LookupSource, Readonly<Record<RequestKind, Lane>>>;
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
  { defaultValue: () => ({ lanes: HashMap.empty(), retry: Option.none() }) },
);

/** A count from the caller's options as a whole number of at least 1, so a limit can never block for good. */
const atLeastOne = (count: number): number => (count >= 1 ? Math.floor(count) : 1);

/** At most `requests` starts in any `millis`. */
interface RateWindow {
  readonly requests: number;
  readonly millis: number;
}

/** How long until another start fits in the window, given the earlier ones, oldest first. */
const waitFor =
  (starts: readonly number[], now: number) =>
  ({ requests, millis }: RateWindow): number =>
    Option.match(Array.get(starts, starts.length - requests), {
      onNone: () => 0,
      // At most one window, even if the clock has been set back.
      onSome: (start) => Math.min(Math.max(start + millis - now, 0), millis),
    });

/** The longest interval taken from a header, so that no response can stop lookups for good. */
const MAX_HEADER_SECONDS = 60;

/** A header holding a whole number of at least 1, with an optional `s` for seconds. */
const positiveHeader = (headers: Headers.Headers, name: string): Option.Option<number> =>
  Headers.get(headers, name).pipe(
    Option.map((value) => value.trim()),
    Option.filter((value) => /^\d{1,9}s?$/.test(value)),
    Option.map((value) => Number.parseInt(value, 10)),
    Option.filter((count) => count >= 1),
  );

/** The rate a response's `x-rate-limit-limit` and `x-rate-limit-interval` state. */
const headerRate = (headers: Headers.Headers): Option.Option<RateWindow> =>
  Option.all({
    requests: positiveHeader(headers, "x-rate-limit-limit"),
    seconds: Option.filter(
      positiveHeader(headers, "x-rate-limit-interval"),
      (seconds) => seconds <= MAX_HEADER_SECONDS,
    ),
  }).pipe(Option.map(({ requests, seconds }) => ({ requests, millis: seconds * 1000 })));

/**
 * Lets no more than `rate` start. The turnstile is held while waiting, so
 * callers start in the order they came, and one interrupted while waiting
 * records nothing. A slower rate read from headers applies on top of the
 * configured one until a response states a faster one.
 */
const makeRate = Effect.fnUntraced(function* (rate: LookupRate) {
  const configured: RateWindow = {
    requests: atLeastOne(rate.requests),
    millis: Duration.toMillis(Duration.fromInputUnsafe(rate.interval)),
  };
  const turnstile = yield* Semaphore.make(1);
  const windows = yield* Ref.make<Array.NonEmptyReadonlyArray<RateWindow>>([configured]);
  // The latest starts, oldest first, no more than the windows look back at.
  const starts = yield* Ref.make<readonly number[]>([]);

  const takeTurn = turnstile.withPermit(
    Effect.gen(function* () {
      const limits = yield* Ref.get(windows);
      const recent = yield* Ref.get(starts);
      const now = yield* Clock.currentTimeMillis;
      yield* Effect.sleep(Math.max(...Array.map(limits, waitFor(recent, now))));
      const started = yield* Clock.currentTimeMillis;
      const kept = Math.max(...Array.map(limits, ({ requests }) => requests));
      yield* Ref.set(starts, Array.takeRight(Array.append(recent, started), kept));
    }),
  );
  const observe = (headers: Headers.Headers) =>
    Option.match(headerRate(headers), {
      onNone: () => Effect.void,
      onSome: (stated) =>
        Ref.set(
          windows,
          stated.requests * configured.millis < configured.requests * stated.millis
            ? [configured, stated]
            : [configured],
        ),
    });
  return { takeTurn, observe };
});

/** One source's lanes: `list` requests have their own rate when the service publishes one, and share the rest. */
const makeLanes = Effect.fnUntraced(function* (limit: PublishedLimit) {
  const slots = yield* Effect.transposeOption(
    Option.map(Option.fromUndefinedOr(limit.concurrency), (count) =>
      Semaphore.make(atLeastOne(count)),
    ),
  );
  const rate = yield* Effect.transposeOption(
    Option.map(Option.fromUndefinedOr(limit.rate), makeRate),
  );
  const listRate = yield* Effect.transposeOption(
    Option.map(Option.fromUndefinedOr(limit.listRate), makeRate),
  );

  const laneOf = (own: typeof rate): Lane => ({
    pace: (self) => {
      const started = Option.isSome(own) ? Effect.andThen(own.value.takeTurn, self) : self;
      return Option.isSome(slots) ? slots.value.withPermit(started) : started;
    },
    observe: (headers) =>
      limit.followsHeaders === true && Option.isSome(own)
        ? own.value.observe(headers)
        : Effect.void,
  });
  return { single: laneOf(rate), list: laneOf(Option.orElse(listRate, () => rate)) };
});

/**
 * Builds the {@link ExchangePolicy} for a layer's options. A source the
 * caller names in `limits` gets that limit alone, and any other what it
 * publishes. The limits' state lives as long as the policy, so every lookup
 * of one layer shares it.
 *
 * @since 0.5.0
 */
export const exchangePolicyOf = Effect.fnUntraced(function* (options: {
  readonly limits: Partial<Record<LookupSource, LookupLimit>>;
  readonly published: Partial<Record<LookupSource, PublishedLimit>>;
  readonly retry: Option.Option<LookupRetry>;
}) {
  const lanes = HashMap.fromIterable(
    yield* Effect.forEach(
      LookupSource.literals,
      (source) =>
        Effect.map(
          makeLanes(options.limits[source] ?? options.published[source] ?? {}),
          (own) => [source, own] as const,
        ),
      { concurrency: 1 },
    ),
  );

  const policy: ExchangePolicy = { lanes, retry: options.retry };
  return policy;
});

/** The lane outside any policy: no waiting, and nothing to slow down. */
const OPEN_LANE: Lane = { pace: identity, observe: () => Effect.void };

/** The lane of one kind of request to one source. */
const laneFor = (policy: ExchangePolicy, source: LookupSource, kind: RequestKind): Lane =>
  Option.match(HashMap.get(policy.lanes, source), {
    onNone: () => OPEN_LANE,
    onSome: (lanes) => lanes[kind],
  });

/**
 * Takes in the rate limit a response's headers state, for the sources whose
 * published limits say to.
 *
 * @since 0.6.0
 */
export const observeRateLimit = (
  { headers }: HttpClientResponse.HttpClientResponse,
  source: LookupSource,
  kind: RequestKind,
): Effect.Effect<void> =>
  Effect.flatMap(Effect.service(CurrentExchangePolicy), (policy) =>
    laneFor(policy, source, kind).observe(headers),
  );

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
      Array.contains(TRANSIENT_STATUSES, reason.status),
    ),
    Match.when({ _tag: "LookupFailed" }, ({ reason }) =>
      Array.contains(TRANSIENT_REASONS, reason._tag),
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
  kind: RequestKind = "single",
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
      laneFor(policy, source, kind).pace,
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
