/**
 * Unit tests for the `./rdf` entry's source side: DOI content negotiation for
 * `text/turtle` and `application/ld+json` (stubbed HTTP, asserting the Accept
 * header and path encoding), and RDFa / Microdata embedded page metadata. The
 * network is stubbed at `FetchHttpClient.Fetch`.
 *
 * @module tests/unit/rdf-sources
 */

import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { type Doi, decodeDoi } from "@thomasfosterau/effect-bib/Identifiers";
import { LookupFailed } from "@thomasfosterau/effect-bib/Sources";
import { Doi as DoiRdf, Embedded } from "@thomasfosterau/effect-bib/rdf";
import { expectAt, expectParsed, expectSome } from "./assert.ts";
import { filteredClient, stubRouter, withLayer } from "./sources/stub-http.ts";

const doi: Doi = expectSome(decodeDoi("10.5281/zenodo.1234567"), "a DOI");
const url = "https://doi.org/10.5281/zenodo.1234567";

const TURTLE_BODY = `
@prefix schema: <https://schema.org/> .
@prefix dcterms: <http://purl.org/dc/terms/> .
<https://doi.org/10.5281/zenodo.1234567> a schema:Dataset ;
  dcterms:title "A Dataset" ;
  schema:name "A Dataset" ;
  schema:identifier "10.5281/zenodo.1234567" ;
  schema:author [ a schema:Person ; schema:name "Doe, Jane" ] .
`;

const toJsonText = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const JSONLD_BODY = toJsonText({
  "@context": { schema: "https://schema.org/", dcterms: "http://purl.org/dc/terms/" },
  "@id": "https://doi.org/10.5281/zenodo.1234567",
  "@type": "schema:Dataset",
  "dcterms:title": "A Dataset",
  "schema:identifier": "10.5281/zenodo.1234567",
});

describe("Doi.lookupDoiTurtle / lookupDoiJsonLd", () => {
  it.effect("negotiates text/turtle and reads the dataset into a record", () =>
    Effect.gen(function* () {
      const { layer, urls, accepts } = stubRouter({
        [url]: { status: 200, body: {}, raw: TURTLE_BODY, contentType: "text/turtle" },
      });
      const result = yield* withLayer(
        Effect.gen(function* () {
          const client = yield* filteredClient;
          return yield* DoiRdf.lookupDoiTurtle(client, doi);
        }),
        layer,
      );
      expect(urls).toEqual([url]);
      expect(accepts).toEqual(["text/turtle"]);
      const record = expectSome(result, "a record");
      expect(record.title).toBe("A Dataset");
      expect(record.identifiers.doi).toBe(doi);
      expect(record.author?.[0]?.family).toBe("Doe");
      expect(record.provenance).toEqual({
        source: "csl-json",
        retrievedBy: { identifierType: "doi", identifier: doi, endpoint: "https://doi.org" },
      });
    }),
  );

  it.effect("negotiates application/ld+json and reads the document into a record", () =>
    Effect.gen(function* () {
      const { layer, accepts } = stubRouter({
        [url]: { status: 200, body: {}, raw: JSONLD_BODY, contentType: "application/ld+json" },
      });
      const result = yield* withLayer(
        Effect.gen(function* () {
          const client = yield* filteredClient;
          return yield* DoiRdf.lookupDoiJsonLd(client, doi);
        }),
        layer,
      );
      expect(accepts).toEqual(["application/ld+json"]);
      const record = expectSome(result, "a record");
      expect(record.title).toBe("A Dataset");
      expect(record.identifiers.doi).toBe(doi);
    }),
  );

  it.effect("percent-encodes each path segment of the DOI", () =>
    Effect.gen(function* () {
      const odd = expectSome(decodeDoi("10.1000/a#b?c"), "a DOI");
      const { layer, urls } = stubRouter({});
      yield* withLayer(
        Effect.gen(function* () {
          const client = yield* filteredClient;
          return yield* DoiRdf.lookupDoiTurtle(client, odd);
        }),
        layer,
      );
      expect(urls).toEqual(["https://doi.org/10.1000/a%23b%3Fc"]);
    }),
  );

  it.effect("returns Option.none on a clean 404", () =>
    Effect.gen(function* () {
      const { layer } = stubRouter({});
      const result = yield* withLayer(
        Effect.gen(function* () {
          const client = yield* filteredClient;
          return yield* DoiRdf.lookupDoiJsonLd(client, doi);
        }),
        layer,
      );
      expect(Option.isNone(result)).toBe(true);
    }),
  );

  it.effect("follows a redirect to an agency host and reads the record there", () =>
    Effect.gen(function* () {
      const agency = "https://data.crossref.org/10.5281/zenodo.1234567";
      const { layer, urls } = stubRouter({
        [url]: { status: 302, body: {}, location: agency },
        [agency]: { status: 200, body: {}, raw: TURTLE_BODY, contentType: "text/turtle" },
      });
      const result = yield* withLayer(
        Effect.gen(function* () {
          const client = yield* filteredClient;
          return yield* DoiRdf.lookupDoiTurtle(client, doi);
        }),
        layer,
      );
      expect(urls).toEqual([url, agency]);
      expect(expectSome(result, "a record").title).toBe("A Dataset");
    }),
  );

  it.effect("refuses a redirect off the agency allow-list", () =>
    Effect.gen(function* () {
      const { layer } = stubRouter({
        [url]: { status: 302, body: {}, location: "https://evil.example.com/x" },
      });
      const failure = yield* Effect.flip(
        withLayer(
          Effect.gen(function* () {
            const client = yield* filteredClient;
            return yield* DoiRdf.lookupDoiTurtle(client, doi);
          }),
          layer,
        ),
      );
      expect(failure).toBeInstanceOf(LookupFailed);
    }),
  );

  it.effect("skips a described node with no identifier and keeps the DOI's own record", () =>
    Effect.gen(function* () {
      const body = `${TURTLE_BODY}
@prefix schema: <https://schema.org/> .
<https://example.org/other> a schema:Dataset ; schema:name "Other" .
`;
      const { layer } = stubRouter({
        [url]: { status: 200, body: {}, raw: body, contentType: "text/turtle" },
      });
      const result = yield* withLayer(
        Effect.gen(function* () {
          const client = yield* filteredClient;
          return yield* DoiRdf.lookupDoiTurtle(client, doi);
        }),
        layer,
      );
      expect(expectSome(result, "a record").title).toBe("A Dataset");
    }),
  );

  it.effect("fails with LookupFailed on a 5xx and on an unparseable body", () =>
    Effect.gen(function* () {
      const down = stubRouter({ [url]: { status: 503, body: {} } });
      const failure = yield* Effect.flip(
        withLayer(
          Effect.gen(function* () {
            const client = yield* filteredClient;
            return yield* DoiRdf.lookupDoiTurtle(client, doi);
          }),
          down.layer,
        ),
      );
      expect(failure).toBeInstanceOf(LookupFailed);

      const bad = stubRouter({
        [url]: { status: 200, body: {}, raw: "not turtle {{{", contentType: "text/turtle" },
      });
      const badFailure = yield* Effect.flip(
        withLayer(
          Effect.gen(function* () {
            const client = yield* filteredClient;
            return yield* DoiRdf.lookupDoiTurtle(client, doi);
          }),
          bad.layer,
        ),
      );
      expect(badFailure).toBeInstanceOf(LookupFailed);
    }),
  );
});

describe("Embedded RDFa / Microdata", () => {
  const RDFA_PAGE = `<html xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:foaf="http://xmlns.com/foaf/0.1/">
  <head>
    <meta property="dc:title" content="RDFa Article"/>
    <meta property="dc:identifier" content="10.5281/zenodo.1234567"/>
  </head>
  <body>
    <span property="dc:creator" typeof="foaf:Person"><span property="foaf:name">Jane Doe</span></span>
  </body>
</html>`;

  const MICRODATA_PAGE = `<html><body>
  <div itemscope itemtype="https://schema.org/ScholarlyArticle">
    <span itemprop="name">Microdata Article</span>
    <meta itemprop="identifier" content="10.5281/zenodo.7654321"/>
  </div>
</body></html>`;

  it.effect("reads RDFa metadata into a record stamped html", () =>
    Effect.gen(function* () {
      const outcomes = yield* Embedded.parseEmbeddedRdf(RDFA_PAGE, {
        url: "https://example.org/page",
      });
      expect(outcomes.length).toBe(1);
      const record = expectParsed(expectAt(outcomes, 0));
      expect(record.title).toBe("RDFa Article");
      expect(record.identifiers.doi).toBe(doi);
      expect(record.provenance).toEqual({ source: "html" });
    }),
  );

  it.effect("reads Microdata into a record", () =>
    Effect.gen(function* () {
      const outcomes = yield* Embedded.parseEmbeddedRdf(MICRODATA_PAGE);
      expect(outcomes.length).toBe(1);
      const record = expectParsed(expectAt(outcomes, 0));
      expect(record.title).toBe("Microdata Article");
      expect(record.type).toBe("article-journal");
      expect(record.identifiers.doi).toBe("10.5281/zenodo.7654321");
    }),
  );

  it.effect("reads records leniently via embeddedRdfRecords and extracts the raw dataset", () =>
    Effect.gen(function* () {
      const records = yield* Embedded.embeddedRdfRecords(RDFA_PAGE);
      expect(records.length).toBe(1);
      expect(records[0]?.title).toBe("RDFa Article");
      const dataset = yield* Embedded.extractEmbeddedRdf(MICRODATA_PAGE, {
        url: "https://example.org/p",
      });
      expect(dataset.size).toBeGreaterThan(0);
    }),
  );

  it.effect("reports input over the cap as one too-large outcome", () =>
    Effect.gen(function* () {
      const outcomes = yield* Embedded.parseEmbeddedRdf(RDFA_PAGE, { maxInputLength: 10 });
      expect(outcomes).toEqual([
        { outcome: "skipped", reason: "too-large", position: Option.none() },
      ]);
    }),
  );

  it.effect("reports an unparseable JSON-LD block as one malformed outcome", () =>
    Effect.gen(function* () {
      const page =
        '<html><head><script type="application/ld+json">{bad json</script></head><body></body></html>';
      expect(yield* Embedded.parseEmbeddedRdf(page)).toEqual([
        { outcome: "skipped", reason: "malformed", position: Option.none() },
      ]);
    }),
  );

  it.effect("yields no records for a page with no structured data", () =>
    Effect.gen(function* () {
      expect(yield* Embedded.parseEmbeddedRdf("<html><body><p>nothing</p></body></html>")).toEqual(
        [],
      );
    }),
  );
});
