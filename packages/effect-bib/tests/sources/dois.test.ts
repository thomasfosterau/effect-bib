/**
 * How DOI lookups share requests, and the keys and published limits the
 * layer applies. The services are a stub `HttpClient` that answers for every
 * DOI it is not told to leave out.
 */

import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { format, formatJson } from "effect/Formatter";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";
import * as Tracer from "effect/Tracer";
import * as TestClock from "effect/testing/TestClock";
import { Headers, HttpClient, HttpClientError, HttpClientResponse } from "effect/http";
import { Doi } from "@thomasfosterau/effect-bib/Identifiers";
import {
  BiblioLookup,
  biblioLookupClientLayer,
  type BiblioLookupOptions,
} from "@thomasfosterau/effect-bib/Sources";
import { expectSome } from "../assert.ts";
import { withLayer } from "./stub-http.ts";

const EMAIL = "ops@example.org";
const KEY = "secret-openalex-key";
const CREDENTIALS = { openAlexApiKey: Redacted.make(KEY) };

interface Asked {
  readonly at: number;
  readonly url: URL;
  readonly authorization: Option.Option<string>;
}

/** What the stub does other than answer for every DOI. */
interface Behaviour {
  /** DOIs a list request leaves out. */
  readonly unlisted?: readonly string[];
  /** DOIs neither kind of request finds. */
  readonly unknown?: readonly string[];
  readonly listStatus?: number;
  /** What a list request gets in place of an answer: a web page, or a lost connection. */
  readonly listFault?: "page" | "lost";
  readonly status?: number;
  readonly headers?: (url: URL, nth: number) => Record<string, string>;
}

const crossrefWork = (id: string) => ({
  DOI: id.toUpperCase(),
  type: "journal-article",
  title: [`Title of ${id}`],
  "container-title": ["A Journal"],
  issued: { "date-parts": [[2020, 5]] },
});

const openAlexWork = (id: string) => ({
  doi: `https://doi.org/${id}`,
  title: `Title of ${id}`,
  type: "article",
});

/** The DOIs of a list request, or none for a request for one record. */
const listed = (url: URL): readonly string[] =>
  Array.map((url.searchParams.get("filter") ?? "").split(/[,|]/), (value) =>
    value.replace(/^doi:/, ""),
  );

const isList = (url: URL): boolean => url.pathname === "/works";

const answer = (url: URL, { unlisted = [], unknown = [] }: Behaviour): Schema.Json => {
  const crossref = url.hostname === "api.crossref.org";
  if (isList(url)) {
    const works = Array.filter(listed(url), (id) => ![...unlisted, ...unknown].includes(id));
    return crossref
      ? { message: { items: Array.map(works, crossrefWork) } }
      : { results: Array.map(works, openAlexWork) };
  }
  const id = decodeURIComponent(url.pathname.replace(/^\/works\/(doi:)?/, ""));
  return crossref ? { message: crossrefWork(id) } : openAlexWork(id);
};

const services = (behaviour: Behaviour = {}) => {
  const asked: Asked[] = [];
  const client = HttpClient.make((request, url) =>
    Effect.gen(function* () {
      asked.push({
        at: yield* Clock.currentTimeMillis,
        url,
        authorization: Headers.get(request.headers, "authorization"),
      });
      const single = decodeURIComponent(url.pathname);
      const missing = Array.some(behaviour.unknown ?? [], (id) => single.endsWith(id));
      const status =
        (isList(url) ? behaviour.listStatus : undefined) ??
        behaviour.status ??
        (missing ? 404 : 200);
      if (isList(url) && behaviour.listFault === "lost")
        return yield* new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({ request }),
        });

      if (isList(url) && behaviour.listFault === "page")
        return HttpClientResponse.fromWeb(request, new Response("<html>"));
      return HttpClientResponse.fromWeb(
        request,
        Response.json(answer(url, behaviour), {
          status,
          headers: behaviour.headers?.(url, asked.length) ?? {},
        }),
      );
    }),
  );
  return { asked, layer: Layer.succeed(HttpClient.HttpClient, client) };
};

/** Lets responses, whose bodies arrive on the real event loop, be read before the test clock moves. */
const settle = Effect.repeat(
  Effect.callback<void>((resume) => {
    setImmediate(() => resume(Effect.void));
  }),
  { times: 60 },
);

/** Runs `use` over the lookup layer, moving the test clock on far enough for every wait. */
const run = <A, E>(
  client: Layer.Layer<HttpClient.HttpClient>,
  options: Partial<BiblioLookupOptions>,
  use: (lookup: BiblioLookup["Service"]) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(Effect.flatMap(BiblioLookup, use));
    yield* Effect.repeat(Effect.andThen(settle, TestClock.adjust("100 millis")), { times: 150 });
    return yield* Fiber.join(fiber);
  }).pipe(
    withLayer(
      biblioLookupClientLayer({
        contact: { product: "biblio-tests/0.0", email: EMAIL },
        ...options,
      }).pipe(Layer.provide(client)),
    ),
  );

const dois = (count: number): readonly Doi[] =>
  Array.makeBy(count, (index) => Doi.make(`10.5555/work.${index}`));

const together = (ids: readonly string[]) => (lookup: BiblioLookup["Service"]) =>
  Effect.forEach(ids, (id) => lookup.byDoiRecord(id), { concurrency: "unbounded" });

const inTurn = (ids: readonly string[]) => (lookup: BiblioLookup["Service"]) =>
  Effect.forEach(ids, (id) => lookup.byDoiRecord(id), { concurrency: 1 });

const times = (asked: readonly Asked[]) => Array.map(asked, ({ at }) => at);

const openAlex = (count: number) => (lookup: BiblioLookup["Service"]) =>
  Effect.forEach(Array.range(1, count), () => lookup.byTitle("a work"), {
    concurrency: "unbounded",
  });
/** `count` requests for one record each, all wanted at once: a DOI with a comma is never listed. */
const singles = (count: number) => together(Array.makeBy(count, (index) => `10.5555/a,${index}`));

const stating = (limit: string, interval: string) => ({
  "x-rate-limit-limit": limit,
  "x-rate-limit-interval": interval,
});
const comma = (count: number) => `10.5555/a,${count}`;

const askAndLog = (lookup: BiblioLookup["Service"]) =>
  lookup.byDois(dois(2)).pipe(Effect.tapCause((cause) => Effect.logError("failed", cause)));

describe("byDois", () => {
  it.effect("asks for 100 at a time and leaves out what is not found", () =>
    Effect.gen(function* () {
      const { asked, layer } = services({ unknown: ["10.5555/work.7", "10.5555/work.249"] });
      const found = yield* run(layer, {}, (lookup) => lookup.byDois(dois(250)));
      expect(Array.map(asked, ({ url }) => listed(url).length)).toEqual([100, 100, 50]);
      expect(HashMap.size(found)).toBe(248);
      expect(HashMap.has(found, Doi.make("10.5555/work.7"))).toBe(false);
      expect(expectSome(HashMap.get(found, Doi.make("10.5555/work.8")))).toMatchObject({
        title: "Title of 10.5555/work.8",
        identifiers: { doi: "10.5555/work.8" },
      });
    }),
  );

  it.effect("asks for a DOI once, and not at all when there are none", () =>
    Effect.gen(function* () {
      const { asked, layer } = services();
      yield* run(layer, {}, (lookup) => lookup.byDois([...dois(3), ...dois(3)]));
      yield* run(layer, {}, (lookup) => lookup.byDois([]));
      expect(Array.map(asked, ({ url }) => listed(url).length)).toEqual([3]);
    }),
  );

  it.effect("asks on its own for a DOI the filter syntax cannot hold", () =>
    Effect.gen(function* () {
      const { asked, layer } = services();
      const odd = Doi.make("10.5555/a,b|c");
      const found = yield* run(layer, {}, (lookup) => lookup.byDois([...dois(2), odd]));
      expect(HashMap.size(found)).toBe(3);
      expect(Array.filter(asked, ({ url }) => isList(url))).toHaveLength(1);
      expect(asked).toHaveLength(2);
    }),
  );

  it.effect("splits long DOIs over URLs OpenAlex accepts", () =>
    Effect.gen(function* () {
      const { asked, layer } = services();
      const long = Array.makeBy(100, (index) => Doi.make(`10.5555/${"<é>".repeat(60)}${index}`));
      const found = yield* run(layer, { limits: { openalex: {} } }, (lookup) =>
        lookup.byDois(long),
      );
      expect(HashMap.size(found)).toBe(100);
      expect(Math.max(...Array.map(asked, ({ url }) => url.href.length))).toBeLessThan(8_190);
    }),
  );

  it.effect("fails when a request does", () =>
    Effect.gen(function* () {
      const { layer } = services({ status: 503 });
      expect(yield* Effect.flip(run(layer, {}, (lookup) => lookup.byDois(dois(2))))).toMatchObject({
        source: "openalex",
        reason: { status: 503 },
      });
    }),
  );
});

describe("byDoiRecord", () => {
  it.effect("shares a request between concurrent lookups, with the same records", () =>
    Effect.gen(function* () {
      const shared = services();
      const alone = services();
      const ids = dois(3);
      const records = yield* run(shared.layer, {}, together(ids));
      expect(records).toEqual(yield* run(alone.layer, {}, inTurn(ids)));
      expect(Array.map(shared.asked, ({ url }) => listed(url))).toEqual([ids]);
      expect(Array.map(alone.asked, ({ url }) => isList(url))).toEqual([false, false, false]);
    }),
  );

  it.effect("asks again for what the list leaves out, which may be a replaced DOI", () =>
    Effect.gen(function* () {
      const { asked, layer } = services({
        unlisted: ["10.5555/work.1"],
        unknown: ["10.5555/work.2"],
      });
      const records = yield* run(layer, {}, together(dois(3)));
      expect(Array.map(records, Option.isSome)).toEqual([true, true, false]);
      expect(asked).toHaveLength(3);
    }),
  );

  it.effect.each<readonly [string, Behaviour]>([
    ["rejects the list", { listStatus: 400 }],
    ["answers the list with something else", { listFault: "page" }],
  ])("asks one by one when Crossref %s", ([, behaviour]) =>
    Effect.gen(function* () {
      const { asked, layer } = services(behaviour);
      const records = yield* run(layer, {}, together(dois(2)));
      expect(Array.map(records, Option.isSome)).toEqual([true, true]);
      expect(asked).toHaveLength(3);
    }),
  );

  it.effect.each<readonly [string, Behaviour]>([
    ["refuses the caller", { listStatus: 403 }],
    ["cannot be reached", { listFault: "lost" }],
  ])("does not ask one by one when Crossref %s", ([, behaviour]) =>
    Effect.gen(function* () {
      const { asked, layer } = services(behaviour);
      yield* Effect.flip(run(layer, {}, together(dois(2))));
      expect(asked).toHaveLength(1);
    }),
  );
});

describe("the OpenAlex key", () => {
  it.effect("goes on every OpenAlex request and no other", () =>
    Effect.gen(function* () {
      const { asked, layer } = services();
      yield* run(layer, { credentials: CREDENTIALS }, (lookup) =>
        Effect.all(
          [
            lookup.byTitle("a work"),
            lookup.byDois(dois(1)),
            lookup.byDois(dois(2)),
            lookup.byDoiRecord("10.5555/1"),
          ],
          { concurrency: 1 },
        ),
      );
      expect(Array.map(asked, ({ url, authorization }) => [url.hostname, authorization])).toEqual([
        ["api.openalex.org", Option.some(`Bearer ${KEY}`)],
        ["api.openalex.org", Option.some(`Bearer ${KEY}`)],
        ["api.openalex.org", Option.some(`Bearer ${KEY}`)],
        ["api.crossref.org", Option.none()],
      ]);
    }),
  );

  it.effect("stays out of failures, spans and logs", () =>
    Effect.gen(function* () {
      const seen: string[] = [];
      const tracer = Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options);
          seen.push(span.name);
          span.attribute = (key, value) => {
            seen.push(`${key}=${format(value)}`);
          };
          return span;
        },
      });
      const logger = Logger.make((entry) => {
        seen.push(format(entry.message), Cause.pretty(entry.cause));
      });
      const { layer } = services({ status: 401 });
      const failure = yield* Effect.flip(run(layer, { credentials: CREDENTIALS }, askAndLog)).pipe(
        Effect.withTracer(tracer),
        withLayer(Logger.layer([logger])),
      );
      seen.push(formatJson(failure), failure.message);
      expect(seen).toContain("BiblioLookup.byDois");
      expect(seen.join("\n")).toContain("HTTP 401");
      expect(seen.join("\n")).not.toContain(KEY);
    }),
  );
});

/** How many requests start in the second after the first one. */
const inFirstSecond = (asked: readonly Asked[]) => {
  const [first = 0] = times(asked);
  return Array.filter(times(asked), (at) => at < first + 1_000).length;
};

describe("the default limits", () => {
  it.effect.each<
    readonly [string, Partial<BiblioLookupOptions>, ReturnType<typeof openAlex>, number]
  >([
    ["10 a second without an OpenAlex key", {}, openAlex(31), 10],
    ["30 a second with one", { credentials: CREDENTIALS }, openAlex(31), 30],
  ])("are %s", ([, options, use, perSecond]) =>
    Effect.gen(function* () {
      const { asked, layer } = services();
      yield* run(layer, options, use);
      expect(inFirstSecond(asked)).toBe(perSecond);
    }),
  );

  it.effect.each<readonly [string, string, number, number]>([
    ["with an email address", EMAIL, 10, 3],
    ["without one", " ", 5, 1],
  ])("are Crossref's for a caller %s", ([, email, single, list]) =>
    Effect.gen(function* () {
      const contact = { product: "biblio-tests/0.0", email };
      const one = services();
      yield* run(one.layer, { contact }, singles(12));
      expect(inFirstSecond(one.asked)).toBe(single);
      const many = services();
      yield* run(many.layer, { contact }, together(dois(401)));
      const lists = Array.filter(many.asked, ({ url }) => isList(url));
      expect(inFirstSecond(lists)).toBe(list);
    }),
  );

  it.effect("are replaced by the caller's", () =>
    Effect.gen(function* () {
      const { asked, layer } = services({
        headers: () => ({ "x-rate-limit-limit": "1", "x-rate-limit-interval": "1s" }),
      });
      yield* run(layer, { limits: { crossref: {} } }, singles(20));
      expect(Array.dedupe(times(asked))).toEqual([0]);
    }),
  );
});

describe("Crossref's rate limit headers", () => {
  it.effect("slow the kind of request they answer, and only that kind", () =>
    Effect.gen(function* () {
      const { asked, layer } = services({
        headers: (url) => (isList(url) ? stating("1", "2s") : {}),
      });
      yield* run(layer, {}, (lookup) =>
        Effect.gen(function* () {
          yield* together(dois(2))(lookup);
          yield* inTurn(Array.makeBy(3, comma))(lookup);
          yield* together(dois(2))(lookup);
        }),
      );
      expect(Array.map(asked, ({ at, url }) => [isList(url), at])).toEqual([
        [true, 0],
        [false, 0],
        [false, 0],
        [false, 0],
        [true, 2_000],
      ]);
    }),
  );

  it.effect("slow requests for one record, even when they come with a failure", () =>
    Effect.gen(function* () {
      const { asked, layer } = services({ status: 429, headers: () => stating("1", "1") });
      yield* run(layer, {}, (lookup) =>
        Effect.forEach([1, 2, 3], (count) => Effect.exit(lookup.byDoiRecord(comma(count))), {
          concurrency: 1,
        }),
      );
      expect(times(asked)).toEqual([0, 1_000, 2_000]);
    }),
  );

  it.effect("never raise a limit, and give way to a later, faster one", () =>
    Effect.gen(function* () {
      const { asked, layer } = services({
        headers: (_, nth) => (nth === 1 ? stating("1", "3s") : stating("500", "1s")),
      });
      yield* run(layer, {}, inTurn(Array.makeBy(13, comma)));
      expect(times(asked)).toEqual([0, ...Array.replicate(3_000, 10), 4_000, 4_000]);
    }),
  );

  it.effect.each<readonly [string, string, string]>([
    ["zero", "0", "1s"],
    ["words", "few", "1s"],
    ["an interval over a minute", "1", "3600s"],
  ])("are ignored when they hold %s", ([, limit, interval]) =>
    Effect.gen(function* () {
      const { asked, layer } = services({ headers: () => stating(limit, interval) });
      yield* run(layer, {}, inTurn(Array.makeBy(3, comma)));
      expect(times(asked)).toEqual([0, 0, 0]);
    }),
  );
});
