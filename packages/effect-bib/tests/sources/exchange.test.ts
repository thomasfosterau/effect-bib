/**
 * How the lookup layer paces, retries and traces its requests: the network
 * is a stub `HttpClient` that records when each request starts.
 */

import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Schema from "effect/Schema";
import * as Tracer from "effect/Tracer";
import * as TestClock from "effect/testing/TestClock";
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import {
  BiblioLookup,
  biblioLookupClientLayer,
  type BiblioLookupOptions,
} from "@thomasfosterau/effect-bib/Sources";
import { withLayer } from "./stub-http.ts";

const EMAIL = "ops+tests@example.org";
const CONTACT = { product: "biblio-tests/0.0", email: EMAIL } as const;
const DOI = "10.5555/12345678";
const WORK = { message: { title: ["A work"], type: "journal-article", DOI } };

const json = (
  body: Schema.JsonObject,
  status = 200,
  headers: Record<string, string> = {},
): Response => Response.json(body, { status, headers });

/** A client that takes `latency` to answer the nth request with `answer(n)`; `None` is a lost connection. */
const recorder = (
  answer: (nth: number) => Option.Option<Response>,
  latency: Duration.Input = 0,
) => {
  const starts: number[] = [];
  const load = { now: 0, most: 0 };
  const client = HttpClient.make((request) =>
    Effect.gen(function* () {
      starts.push(yield* Clock.currentTimeMillis);
      const nth = starts.length;
      load.now += 1;
      load.most = Math.max(load.most, load.now);
      yield* Effect.sleep(latency).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            load.now -= 1;
          }),
        ),
      );
      const response = answer(nth);
      if (Option.isNone(response))
        return yield* new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({ request }),
        });

      return HttpClientResponse.fromWeb(request, response.value);
    }),
  );
  return { starts, load, layer: Layer.succeed(HttpClient.HttpClient, client) };
};

/** Lets a response body, which arrives on the real event loop, be read before the test clock moves. */
const settle = Effect.callback<void>((resume) => {
  setImmediate(() => resume(Effect.void));
});

/** Runs `use` over the lookup layer, moving the test clock on far enough for every wait. */
const run = <A, E>(
  client: Layer.Layer<HttpClient.HttpClient>,
  options: Omit<BiblioLookupOptions, "contact">,
  use: (lookup: BiblioLookup["Service"]) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(Effect.flatMap(BiblioLookup, use));
    yield* Effect.repeat(Effect.andThen(settle, TestClock.adjust("1 second")), { times: 120 });
    return yield* Fiber.join(fiber);
  }).pipe(
    withLayer(
      biblioLookupClientLayer({ contact: CONTACT, ...options }).pipe(Layer.provide(client)),
    ),
  );

const byDoi = (lookup: BiblioLookup["Service"]) => lookup.byDoiRecord(DOI);

const manyTitles = (count: number) => (lookup: BiblioLookup["Service"]) =>
  Effect.all(
    Array.makeBy(count, () => lookup.byTitle("a work")),
    { concurrency: "unbounded" },
  );

describe("LookupFailed.reason", () => {
  it.effect.each<readonly [string, () => Option.Option<Response>, object]>([
    ["a lost connection", () => Option.none(), { _tag: "Transport" }],
    ["an error status", () => Option.some(json({}, 418)), { _tag: "Status", status: 418 }],
    [
      "a body that is not JSON",
      () => Option.some(new Response("<html>")),
      { _tag: "UnexpectedBody" },
    ],
    [
      "an oversized body",
      () => Option.some(json({}, 200, { "content-length": "999999999" })),
      { _tag: "TooLarge" },
    ],
  ])("names %s", ([, answer, reason]) =>
    Effect.gen(function* () {
      const { layer } = recorder(answer);
      expect(yield* Effect.flip(run(layer, {}, byDoi))).toMatchObject({
        source: "crossref",
        reason,
      });
    }),
  );

  it.effect("names a response that takes too long", () =>
    Effect.gen(function* () {
      const { layer } = recorder(() => Option.some(json(WORK)), "11 seconds");
      expect(yield* Effect.flip(run(layer, {}, byDoi))).toMatchObject({
        reason: { _tag: "Timeout" },
      });
    }),
  );

  it.effect("names a refused redirect", () =>
    Effect.gen(function* () {
      const { layer, starts } = recorder(() =>
        Option.some(
          new Response(null, { status: 302, headers: { location: "https://evil.example/" } }),
        ),
      );
      const failure = yield* Effect.flip(
        run(layer, { retry: {} }, (lookup) => lookup.byDoiCsl(DOI)),
      );
      expect(failure).toMatchObject({ source: "doi", reason: { _tag: "Redirect" } });
      expect(starts).toHaveLength(1);
    }),
  );

  it.effect("can be caught by its tag", () =>
    Effect.gen(function* () {
      const { layer } = recorder(() => Option.some(json({}, 429, { "retry-after": "7" })));
      const wait = yield* run(layer, {}, (lookup) =>
        byDoi(lookup).pipe(
          Effect.as(Option.none<Duration.Duration>()),
          Effect.catchReason("LookupFailed", "Status", ({ retryAfter }) =>
            Effect.succeed(retryAfter),
          ),
        ),
      );
      expect(Option.map(wait, Duration.toMillis)).toEqual(Option.some(7_000));
    }),
  );
});

describe("retry", () => {
  it.effect("is off unless asked for", () =>
    Effect.gen(function* () {
      const { layer, starts } = recorder(() => Option.some(json({}, 503)));
      yield* Effect.flip(run(layer, {}, byDoi));
      expect(starts).toHaveLength(1);
    }),
  );

  it.effect("repeats transient failures, waiting longer each time", () =>
    Effect.gen(function* () {
      const { layer, starts } = recorder((nth) =>
        nth === 1
          ? Option.none()
          : nth === 2
            ? Option.some(json({}, 503))
            : Option.some(json(WORK)),
      );
      const record = yield* run(layer, { retry: { baseDelay: "1 second" } }, byDoi);
      expect(Option.isSome(record)).toBe(true);
      const [first = 0, second = 0, third = 0] = starts;
      // Jitter moves each wait by at most a fifth.
      expect(second - first).toBeGreaterThanOrEqual(800);
      expect(second - first).toBeLessThanOrEqual(1_200);
      expect(third - second).toBeGreaterThanOrEqual(1_600);
      expect(third - second).toBeLessThanOrEqual(2_400);
    }),
  );

  it.effect("gives each attempt its own time limit", () =>
    Effect.gen(function* () {
      const { layer, starts } = recorder(() => Option.some(json(WORK)), "11 seconds");
      const failure = yield* Effect.flip(run(layer, { retry: { times: 2 } }, byDoi));
      expect(failure).toMatchObject({ reason: { _tag: "Timeout" } });
      expect(starts).toHaveLength(3);
    }),
  );

  it.effect.each<readonly [string, () => Response]>([
    ["a client error", () => json({}, 400)],
    ["an unexpected body", () => new Response("<html>")],
    ["a clean 404", () => json({}, 404)],
  ])("does not repeat %s", ([, answer]) =>
    Effect.gen(function* () {
      const { layer, starts } = recorder(() => Option.some(answer()));
      yield* Effect.exit(run(layer, { retry: {} }, byDoi));
      expect(starts).toHaveLength(1);
    }),
  );

  it.effect("does not repeat a refused URL", () =>
    Effect.gen(function* () {
      const { layer } = recorder(() => Option.some(json({})));
      let resolved = 0;
      const resolveAddresses = () =>
        Effect.sync(() => {
          resolved += 1;
          return ["10.0.0.5"];
        });
      const failure = yield* Effect.flip(
        run(layer, { retry: {}, resolveAddresses }, (lookup) =>
          lookup.byUrl("https://example.org/"),
        ),
      );
      expect(failure).toMatchObject({ _tag: "RefusedUrl" });
      expect(resolved).toBe(1);
    }),
  );

  it.effect.each<readonly [string, string, number]>([
    ["seconds", "20", 20_000],
    ["a date", "Thu, 01 Jan 1970 00:00:25 GMT", 25_000],
    ["a date already past", "Wed, 31 Dec 1969 23:59:00 GMT", 0],
    ["an unreadable value", "soon", 0],
  ])("waits as long as a Retry-After in %s asks", ([, value, wait]) =>
    Effect.gen(function* () {
      const { layer, starts } = recorder((nth) =>
        Option.some(nth === 1 ? json({}, 429, { "retry-after": value }) : json(WORK)),
      );
      yield* run(layer, { retry: { baseDelay: "10 millis" } }, byDoi);
      const [first = 0, second = 0] = starts;
      expect(second - first).toBeGreaterThanOrEqual(wait);
      expect(second - first).toBeLessThanOrEqual(wait + 12);
    }),
  );

  it.effect("fails at once when Retry-After is past the longest wait", () =>
    Effect.gen(function* () {
      const { layer, starts } = recorder(() => Option.some(json({}, 429, { "retry-after": "31" })));
      yield* Effect.flip(run(layer, { retry: {} }, byDoi));
      expect(starts).toHaveLength(1);
    }),
  );
});

describe("limits", () => {
  it.effect("keeps no more requests in flight than the source allows", () =>
    Effect.gen(function* () {
      const { layer, load, starts } = recorder(
        () => Option.some(json({ results: [] })),
        "1 second",
      );
      yield* run(layer, { limits: { openalex: { concurrency: 2 } } }, manyTitles(5));
      expect(load.most).toBe(2);
      expect(starts).toEqual([0, 0, 1_000, 1_000, 2_000]);
    }),
  );

  it.effect("starts no more requests in any interval than the source allows", () =>
    Effect.gen(function* () {
      const { layer, starts } = recorder(() => Option.some(json({ results: [] })));
      const rate = { requests: 2, interval: "3 seconds" } as const;
      yield* run(layer, { limits: { openalex: { rate } } }, manyTitles(5));
      expect(starts).toEqual([0, 0, 3_000, 3_000, 6_000]);
    }),
  );

  it.effect("does not count the wait for a turn against the time limit", () =>
    Effect.gen(function* () {
      const { layer, starts } = recorder(() => Option.some(json({ results: [] })));
      const rate = { requests: 1, interval: "30 seconds" } as const;
      yield* run(layer, { limits: { openalex: { rate } } }, manyTitles(3));
      expect(starts).toEqual([0, 30_000, 60_000]);
    }),
  );

  it.effect("counts retries, and frees the source while one waits", () =>
    Effect.gen(function* () {
      const { layer, starts } = recorder((nth) =>
        Option.some(nth === 1 ? json({}, 429, { "retry-after": "5" }) : json({ results: [] })),
      );
      const openalex = { concurrency: 1, rate: { requests: 1, interval: "4 seconds" } } as const;
      yield* run(layer, { limits: { openalex }, retry: { baseDelay: 0 } }, manyTitles(2));
      expect(starts).toEqual([0, 4_000, 8_000]);
    }),
  );

  it.effect("limits each source on its own", () =>
    Effect.gen(function* () {
      const { layer, starts } = recorder((nth) => Option.some(json(nth === 1 ? WORK : {})));
      const rate = { requests: 1, interval: "1 minute" } as const;
      yield* run(layer, { limits: { crossref: { rate } } }, (lookup) =>
        Effect.andThen(byDoi(lookup), lookup.byTitle("a work")),
      );
      expect(starts).toEqual([0, 0]);
    }),
  );

  it.effect("treats a limit below one as one, not as a block", () =>
    Effect.gen(function* () {
      const { layer, starts } = recorder(() => Option.some(json({ results: [] })));
      const openalex = { concurrency: 0, rate: { requests: 0.5, interval: "1 second" } } as const;
      yield* run(layer, { limits: { openalex } }, manyTitles(2));
      expect(starts).toEqual([0, 1_000]);
    }),
  );
});

describe("tracing", () => {
  it.effect("records no contact address or request URL, even when a lookup fails", () =>
    Effect.gen(function* () {
      const spans: Tracer.NativeSpan[] = [];
      const tracer = Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options);
          spans.push(span);
          return span;
        },
      });
      const { layer } = recorder((nth) => Option.some(json({}, nth === 1 ? 200 : 500)));
      yield* run(layer, {}, (lookup) =>
        Effect.andThen(lookup.byTitle("secret title"), Effect.exit(lookup.byTitle("secret title"))),
      ).pipe(Effect.withTracer(tracer));
      const lookupSpans = [
        ["BiblioLookup.byTitle", []],
        ["searchOpenAlexByTitle", []],
        ["BiblioLookup.request", [["biblio.source", "openalex"]]],
      ];
      expect(Array.map(spans, (span) => [span.name, [...span.attributes]])).toEqual([
        ...lookupSpans,
        ...lookupSpans,
      ]);
    }),
  );
});
