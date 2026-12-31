/**
 * Lookups by PMID, arXiv id and any identifier, through the layer over a
 * stub `HttpClient` standing in for every service.
 */

import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { format, formatJson } from "effect/Formatter";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";
import * as Tracer from "effect/Tracer";
import * as TestClock from "effect/testing/TestClock";
import { HttpClient, HttpClientResponse } from "effect/http";
import { parseMedline } from "@thomasfosterau/effect-bib/Parse";
import { type BiblioRecord } from "@thomasfosterau/effect-bib/Record";
import {
  BiblioLookup,
  biblioLookupClientLayer,
  type BiblioLookupOptions,
  type LookupError,
} from "@thomasfosterau/effect-bib/Sources";
import { expectSome } from "../assert.ts";
import { withLayer } from "./stub-http.ts";

const CONTACT = { product: "biblio tests/0.0", email: "ops@example.org" };
const KEY = "secret-ncbi-key";

const medline = (pmid: string) =>
  [
    `PMID- ${pmid}`,
    `TI  - Article ${pmid}`,
    "FAU - Doe, Jane",
    "JT  - Journal of Things",
    "DP  - 2019 Aug 26",
    `AID - 10.5555/pm.${pmid} [doi]`,
    `PMC - PMC${pmid}`,
    "",
  ].join("\n");

/** Answers by host and path; anything it returns none for is a 404. */
type Answers = (url: URL) => Option.Option<Response>;

const text = (body: string, status = 200) => Option.some(new Response(body, { status }));
const json = (body: Schema.JsonObject) => Option.some(Response.json(body));

const pmidsOf = (url: URL): readonly string[] => (url.searchParams.get("id") ?? "").split(",");

/** PubMed holding every article but `absent`, which it reports the way E-utilities does. */
const pubMed =
  (absent: readonly string[] = []): Answers =>
  (url) =>
    url.hostname === "eutils.ncbi.nlm.nih.gov"
      ? text(
          Array.map(pmidsOf(url), (pmid) =>
            absent.includes(pmid)
              ? `id: ${pmid} Error occurred: The following PMID is not available: ${pmid}\n`
              : medline(pmid),
          ).join("\n"),
        )
      : Option.none();

const services = (answers: Answers) => {
  const urls: URL[] = [];
  const starts: number[] = [];
  const client = HttpClient.make((request, url) =>
    Effect.gen(function* () {
      urls.push(url);
      starts.push(yield* Clock.currentTimeMillis);

      return HttpClientResponse.fromWeb(
        request,
        Option.getOrElse(answers(url), () => Response.json({}, { status: 404 })),
      );
    }),
  );
  return { urls, starts, layer: Layer.succeed(HttpClient.HttpClient, client) };
};

const run = <A, E>(
  client: Layer.Layer<HttpClient.HttpClient>,
  use: (lookup: BiblioLookup["Service"]) => Effect.Effect<A, E>,
  options: Partial<BiblioLookupOptions> = {},
) =>
  Effect.flatMap(BiblioLookup, use).pipe(
    withLayer(
      biblioLookupClientLayer({ contact: CONTACT, ...options }).pipe(Layer.provide(client)),
    ),
  );

const settle = Effect.repeat(
  Effect.callback<void>((resume) => {
    setImmediate(() => resume(Effect.void));
  }),
  { times: 60 },
);

const byPmids = (count: number) => (lookup: BiblioLookup["Service"]) =>
  Effect.forEach(Array.range(1, count), (total) => lookup.byPmid(String(total)), {
    concurrency: "unbounded",
  });

/** Eleven lookups one after another, each a request of its own. */
const inTurn = (lookup: BiblioLookup["Service"]) =>
  Effect.forEach(Array.range(1, 11), (count) => lookup.byPmid(String(count)), { concurrency: 1 });

describe("byPmid", () => {
  it.effect("returns what parseMedline reads, and where it came from", () =>
    Effect.gen(function* () {
      const { urls, layer } = services(pubMed());
      const record = expectSome(yield* run(layer, (lookup) => lookup.byPmid("PMID: 31452104")));
      const { provenance, ...fields } = record;
      expect(parseMedline(medline("31452104"))[0]).toMatchObject({ record: fields });
      expect(provenance).toEqual({
        source: "medline",
        retrievedBy: {
          identifierType: "pmid",
          identifier: "31452104",
          endpoint: "https://eutils.ncbi.nlm.nih.gov/entrez/eutils",
        },
      });
      expect(record.identifiers).toEqual({
        pmid: "31452104",
        pmcid: "PMC31452104",
        doi: "10.5555/pm.31452104",
      });
      expect(Array.map(urls, String)).toEqual([
        "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&id=31452104&rettype=medline&retmode=text&tool=biblio-tests%2F0.0&email=ops%40example.org",
      ]);
    }),
  );

  it.effect("asks for up to 200 at a time, and finds nothing for an unknown PMID", () =>
    Effect.gen(function* () {
      const { urls, layer } = services(pubMed(["7"]));
      const records = yield* run(layer, byPmids(201));
      expect(Array.map(urls, (url) => pmidsOf(url).length)).toEqual([200, 1]);
      expect(Array.length(Array.getSomes(records))).toBe(200);
      expect(Array.map(records.slice(5, 8), Option.isSome)).toEqual([true, false, true]);
      const alone = services(pubMed(["7"]));
      expect(yield* run(alone.layer, (lookup) => lookup.byPmid("7"))).toEqual(Option.none());
    }),
  );

  it.effect("never takes another article for the one asked for", () =>
    Effect.gen(function* () {
      const { layer } = services(() => text(medline("1")));
      expect(yield* run(layer, (lookup) => lookup.byPmid("2"))).toEqual(Option.none());
    }),
  );

  it.effect.each([
    ["a web page", "\n<!doctype html><html></html>"],
    ["a JSON error", '{"error":"API rate limit exceeded"}'],
  ] as const)("fails on %s in place of text", ([, body]) =>
    Effect.gen(function* () {
      const { layer } = services(() => text(body));
      expect(yield* Effect.flip(run(layer, (lookup) => lookup.byPmid("2")))).toMatchObject({
        source: "pubmed",
        reason: { _tag: "UnexpectedBody" },
      });
    }),
  );

  it.effect("sends the NCBI key, and keeps it out of failures and spans", () =>
    Effect.gen(function* () {
      const seen: string[] = [];
      const tracer = Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options);
          span.attribute = (key, value) => {
            seen.push(`${key}=${format(value)}`);
          };
          return span;
        },
      });
      const { urls, layer } = services(() => text("", 500));
      const failure = yield* Effect.flip(
        run(layer, (lookup) => lookup.byPmid("2"), {
          credentials: { ncbiApiKey: Redacted.make(KEY) },
        }),
      ).pipe(Effect.withTracer(tracer));
      seen.push(formatJson(failure));
      expect(Array.map(urls, (url) => url.searchParams.get("api_key"))).toEqual([KEY]);
      expect(seen.join("\n")).toContain("HTTP 500");
      expect(seen.join("\n")).toContain("pubmed");
      expect(seen.join("\n")).not.toContain(KEY);
    }),
  );

  it.effect.each<readonly [string, Partial<BiblioLookupOptions>, number]>([
    ["3 requests a second", {}, 3],
    ["10 with a key", { credentials: { ncbiApiKey: Redacted.make(KEY) } }, 10],
  ])("is limited to %s", ([, options, perSecond]) =>
    Effect.gen(function* () {
      const { starts, layer } = services(pubMed());
      const fiber = yield* Effect.forkChild(run(layer, inTurn, options));
      yield* Effect.repeat(Effect.andThen(settle, TestClock.adjust("250 millis")), { times: 20 });
      yield* Fiber.join(fiber);
      expect(Array.filter(starts, (at) => at < 1_000)).toHaveLength(perSecond);
    }),
  );
});

/** DataCite's answer for an arXiv DOI, at the resolver itself. */
const arxiv: Answers = (url) =>
  url.hostname === "doi.org" && url.pathname.startsWith("/10.48550/")
    ? json({ type: "article", title: "A preprint", DOI: decodeURIComponent(url.pathname.slice(1)) })
    : Option.none();

describe("byArxiv", () => {
  it.effect.each([
    ["a new id", "2101.01234", "2101.01234"],
    ["a version", "arXiv:2101.01234v2", "2101.01234"],
    ["an old id", "hep-th/9901001", "hep-th/9901001"],
    ["an old id with a subject class", "math.GT/0309136v1", "math/0309136"],
  ] as const)("resolves %s through its DOI", ([, asked, id]) =>
    Effect.gen(function* () {
      const { urls, layer } = services(arxiv);
      const record = expectSome(yield* run(layer, (lookup) => lookup.byArxiv(asked)));
      expect(Array.map(urls, String)).toEqual([`https://doi.org/10.48550/arxiv.${id}`]);
      expect(record).toMatchObject({
        title: "A preprint",
        identifiers: { arxiv: id, doi: `10.48550/arxiv.${id}` },
        provenance: {
          source: "csl-json",
          retrievedBy: { identifierType: "arxiv", identifier: id },
        },
      });
    }),
  );
});

/** Every service, each giving a record titled after what it was asked for. */
const everything: Answers = (url) =>
  Option.firstSomeOf([
    pubMed()(url),
    arxiv(url),
    HashMap.get(
      HashMap.make(
        [
          "https://api.crossref.org/works/10.5555%2Fcrossref",
          { message: { title: ["From Crossref"], DOI: "10.5555/crossref" } },
        ],
        ["https://doi.org/10.5555/datacite", { type: "dataset", title: "From DataCite" }],
        ["https://openlibrary.org/isbn/9780062316097.json", { title: "From OpenLibrary" }],
      ),
      url.href,
    ).pipe(Option.flatMap(json)),
    url.hostname === "example.org"
      ? Option.some(
          new Response('<meta name="citation_title" content="From a page">', {
            headers: { "content-type": "text/html" },
          }),
        )
      : Option.none(),
    url.pathname.startsWith("/tools/idconv/")
      ? Option.flatMap(
          HashMap.get(
            HashMap.make(
              ["PMC1", { pmid: 11, doi: "10.5555/crossref" }],
              ["PMC2", { doi: "10.5555/crossref" }],
              ["PMC3", { status: "error" }],
            ),
            url.searchParams.get("ids") ?? "",
          ),
          (record: Schema.JsonObject) => json({ records: [record] }),
        )
      : Option.none(),
  ]);

describe("byIdentifier", () => {
  it.effect.each([
    ["a DOI", "10.5555/crossref", "From Crossref"],
    ["a DOI's address", "https://doi.org/10.5555/CROSSREF", "From Crossref"],
    ["a DOI Crossref does not hold", "doi:10.5555/datacite", "From DataCite"],
    ["an arXiv DOI", "10.48550/arXiv.2101.01234", "A preprint"],
    ["an arXiv id", "2101.01234", "A preprint"],
    ["an arXiv address", "https://arxiv.org/abs/hep-th/9901001", "A preprint"],
    ["a PMID", "31452104", "Article 31452104"],
    ["a PMCID", "PMC1", "Article 11"],
    ["a PMCID with only a DOI", "PMCID: PMC2", "From Crossref"],
    ["an ISBN", "978-0-06-231609-7", "From OpenLibrary"],
    ["an ISBN-10", "0062316095", "From OpenLibrary"],
    ["a web address", " https://example.org/article ", "From a page"],
  ] as const)("looks up %s", ([, value, title]) =>
    Effect.gen(function* () {
      const { layer } = services(everything);
      const record = yield* run(layer, (lookup) => lookup.byIdentifier(value));
      expect(expectSome(record, title).title).toBe(title);
    }),
  );

  it.effect.each(["PMC3", "PMC4", "10.5555/nowhere"])("finds nothing for %s", (value) =>
    Effect.gen(function* () {
      const { layer } = services(everything);
      expect(yield* run(layer, (lookup) => lookup.byIdentifier(value))).toEqual(Option.none());
    }),
  );

  it.effect.each<
    readonly [
      string,
      (lookup: BiblioLookup["Service"]) => Effect.Effect<Option.Option<BiblioRecord>, LookupError>,
      object,
    ]
  >([
    ["no identifier", (_) => _.byIdentifier("Sapiens"), { kind: "unknown", value: "Sapiens" }],
    ["a bad check digit", (_) => _.byIdentifier("9780062316098"), { kind: "unknown" }],
    ["another scheme", (_) => _.byIdentifier("ftp://example.org/"), { kind: "unknown" }],
    ["a private address", (_) => _.byIdentifier("http://127.0.0.1/"), { _tag: "RefusedUrl" }],
    ["a PMCID given as a PMID", (_) => _.byPmid("PMC1"), { kind: "pmid" }],
    ["a DOI given as an arXiv id", (_) => _.byArxiv("10.5555/1"), { kind: "arxiv" }],
  ])("refuses %s before any request", ([, use, failure]) =>
    Effect.gen(function* () {
      const { urls, layer } = services(everything);
      expect(yield* Effect.flip(run(layer, use))).toMatchObject(failure);
      expect(urls).toEqual([]);
    }),
  );
});
