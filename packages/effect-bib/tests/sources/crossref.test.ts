/**
 * Fixtures are live-recorded Crossref responses; the network is stubbed at
 * `FetchHttpClient.Fetch`.
 */

import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { decodeDoi } from "@thomasfosterau/effect-bib/Identifiers";
import { MAX_INPUT_LENGTH } from "@thomasfosterau/effect-bib/Parse";
import {
  CrossrefResponse,
  lookupCrossrefByDoi,
  normaliseCrossrefRecord,
} from "../../src/sources/crossref.ts";
import { LookupFailed } from "../../src/sources/errors.ts";
import { filteredClient, stubRouter, withLayer } from "./stub-http.ts";
import { expectSome } from "../assert.ts";
import rayResponseBody from "../fixtures/crossref-ray-2004.json" with { type: "json" };

const decodeResponse = Schema.decodeUnknownSync(CrossrefResponse);
const REQUESTED_DOI = expectSome(decodeDoi("10.1037/0003-066x.59.1.29"), "a DOI");

/** The CSL type a Crossref work of the given `type` normalises to. */
const of = (type: string) =>
  expectSome(normaliseCrossrefRecord({ message: { title: ["X"], type } }, REQUESTED_DOI)).type;

describe("normaliseCrossrefRecord", () => {
  it("normalises a real journal-article response into a CSL record", () => {
    const response = decodeResponse(rayResponseBody);
    const record = expectSome(normaliseCrossrefRecord(response, REQUESTED_DOI), "a record");
    expect(record.type).toBe("article-journal");
    expect(record.title).toBe("How the Mind Hurts and Heals the Body.");
    expect(record["container-title"]).toBe("American Psychologist");
    expect(record.publisher).toBe("American Psychological Association (APA)");
    expect(record.volume).toBe("59");
    expect(record.issue).toBe("1");
    expect(record.page).toBe("29-40");
    expect(record.author).toEqual([{ family: "Ray", given: "Oakley" }]);
    expect(record.issued).toEqual({ "date-parts": [[2004]] });
    expect(record.identifiers.doi).toBe(REQUESTED_DOI);
    // Crossref lists the electronic ISSN first for this journal; the
    // normaliser takes the first checksum-valid one in upstream order.
    expect(record.identifiers.issn).toBe("1935-990X");
  });

  it("maps unlisted Crossref types to article-journal", () => {
    const response = { message: { title: ["X"], type: "some-future-type" } };
    const record = expectSome(normaliseCrossrefRecord(response, REQUESTED_DOI), "a record");
    expect(record.type).toBe("article-journal");
  });

  it("maps book / chapter / conference / thesis types", () => {
    expect(of("book")).toBe("book");
    expect(of("book-chapter")).toBe("chapter");
    expect(of("proceedings-article")).toBe("paper-conference");
    expect(of("dissertation")).toBe("thesis");
  });

  it("returns null when there is no message", () => {
    expect(normaliseCrossrefRecord({}, REQUESTED_DOI)).toStrictEqual(Option.none());
  });

  it("returns null when there is no usable title", () => {
    expect(normaliseCrossrefRecord({ message: {} }, REQUESTED_DOI)).toStrictEqual(Option.none());
  });

  it("falls back to the requested DOI when the upstream echo is malformed", () => {
    const record = expectSome(
      normaliseCrossrefRecord({ message: { title: ["X"], DOI: "not a doi" } }, REQUESTED_DOI),
    );
    expect(record.identifiers.doi).toBe(REQUESTED_DOI);
  });

  it("prefers the upstream-echoed DOI over the requested one", () => {
    const record = expectSome(
      normaliseCrossrefRecord({ message: { title: ["X"], DOI: "10.1038/OTHER" } }, REQUESTED_DOI),
    );
    expect(record.identifiers.doi).toBe("10.1038/other");
  });

  it("falls back to an organisation's bare `name` when family/given are absent", () => {
    const record = expectSome(
      normaliseCrossrefRecord(
        { message: { title: ["X"], author: [{ name: "World Health Organization" }] } },
        REQUESTED_DOI,
      ),
    );
    expect(record.author).toEqual([{ literal: "World Health Organization" }]);
  });

  it("reads numeric volume/issue as CSL strings", () => {
    const record = expectSome(
      normaliseCrossrefRecord({ message: { title: ["X"], volume: 12, issue: 3 } }, REQUESTED_DOI),
    );
    expect(record.volume).toBe("12");
    expect(record.issue).toBe("3");
  });

  it("drops an unusable ISSN rather than failing the record", () => {
    const record = expectSome(
      normaliseCrossrefRecord({ message: { title: ["X"], ISSN: ["not-an-issn"] } }, REQUESTED_DOI),
    );
    expect(record.identifiers.issn).toBeUndefined();
  });

  it("omits container-title/publisher/dates when absent", () => {
    const record = expectSome(
      normaliseCrossrefRecord({ message: { title: ["X"] } }, REQUESTED_DOI),
    );
    expect(record["container-title"]).toBeUndefined();
    expect(record.publisher).toBeUndefined();
    expect(record.issued).toBeUndefined();
  });
});

describe("lookupCrossrefByDoi", () => {
  it.effect("resolves via the percent-encoded Crossref path", () =>
    Effect.gen(function* () {
      const { urls, layer } = stubRouter({
        [`https://api.crossref.org/works/${encodeURIComponent(REQUESTED_DOI)}`]: {
          status: 200,
          body: rayResponseBody,
        },
      });
      const result = yield* withLayer(
        Effect.gen(function* () {
          const client = yield* filteredClient;
          return yield* lookupCrossrefByDoi(client, REQUESTED_DOI);
        }),
        layer,
      );
      expect(Option.isSome(result)).toBe(true);
      expect(expectSome(result).title).toBe("How the Mind Hurts and Heals the Body.");
      expect(urls[0]).toBe(`https://api.crossref.org/works/${encodeURIComponent(REQUESTED_DOI)}`);
    }),
  );

  it.effect("returns Option.none on a clean 404", () =>
    Effect.gen(function* () {
      const { layer } = stubRouter({});
      const result = yield* withLayer(
        Effect.gen(function* () {
          const client = yield* filteredClient;
          return yield* lookupCrossrefByDoi(client, REQUESTED_DOI);
        }),
        layer,
      );
      expect(Option.isNone(result)).toBe(true);
    }),
  );

  it.effect("fails safely with LookupFailed when the body has the wrong shape", () =>
    Effect.gen(function* () {
      const { layer } = stubRouter({
        [`https://api.crossref.org/works/${encodeURIComponent(REQUESTED_DOI)}`]: {
          status: 200,
          body: { message: "not an object secret https://user:pw@example.org/?api_key=secret" },
        },
      });
      const failure = yield* Effect.flip(
        withLayer(
          Effect.gen(function* () {
            const client = yield* filteredClient;
            return yield* lookupCrossrefByDoi(client, REQUESTED_DOI);
          }),
          layer,
        ),
      );
      expect(failure).toBeInstanceOf(LookupFailed);
      expect(failure.description).toBe("crossref response did not match the expected shape");
      expect(failure.description).not.toContain("secret");
      expect(failure.description).not.toContain("https://");
    }),
  );

  it.effect("refuses a fixed-host JSON body declared over the input cap", () =>
    Effect.gen(function* () {
      const { layer } = stubRouter({
        [`https://api.crossref.org/works/${encodeURIComponent(REQUESTED_DOI)}`]: {
          status: 200,
          body: { message: { title: ["X"] } },
          headers: { "content-length": String(MAX_INPUT_LENGTH + 1) },
        },
      });
      const failure = yield* Effect.flip(
        withLayer(
          Effect.gen(function* () {
            const client = yield* filteredClient;
            return yield* lookupCrossrefByDoi(client, REQUESTED_DOI);
          }),
          layer,
        ),
      );
      expect(failure).toMatchObject({
        source: "crossref",
        description: expect.stringContaining("larger than"),
      });
    }),
  );
});
