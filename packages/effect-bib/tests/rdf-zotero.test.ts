/**
 * Unit tests for the `./rdf` entry's Zotero RDF (RDF/XML) reader and writer:
 * import of a Zotero export sample, export round-trip, and the malformed /
 * over-cap / import-policy outcomes. No network.
 *
 * @module tests/unit/rdf-zotero
 */

import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { describe, expect } from "vite-plus/test";
import { Term } from "@thomasfosterau/effect-rdf";
import { Zotero } from "@thomasfosterau/effect-bib/rdf";
import { decodeDoi } from "@thomasfosterau/effect-bib/Identifiers";
import type { BiblioRecord } from "@thomasfosterau/effect-bib/Record";
import { expectAt, expectParsed, expectSome } from "./assert.ts";

const doi = expectSome(decodeDoi("10.1038/nature12373"), "a DOI");

/** A Zotero RDF export of one journal article. */
const ZOTERO_RDF = `<?xml version="1.0"?>
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
         xmlns:z="http://www.zotero.org/namespaces/export#"
         xmlns:dc="http://purl.org/dc/elements/1.1/"
         xmlns:dcterms="http://purl.org/dc/terms/"
         xmlns:foaf="http://xmlns.com/foaf/0.1/"
         xmlns:prism="http://prismstandard.org/namespaces/basic/2.0/">
  <bib:Article xmlns:bib="http://purl.org/net/biblio#" rdf:about="https://doi.org/10.1038/nature12373">
    <z:itemType>journalArticle</z:itemType>
    <dc:title>An example article</dc:title>
    <dc:creator>
      <foaf:Person>
        <foaf:lastName>Doe</foaf:lastName>
        <foaf:firstName>Jane</foaf:firstName>
      </foaf:Person>
    </dc:creator>
    <dc:identifier>10.1038/nature12373</dc:identifier>
    <dcterms:issued>2013</dcterms:issued>
    <dc:publisher>Example Press</dc:publisher>
    <prism:publicationName>Journal of Examples</prism:publicationName>
    <prism:volume>12</prism:volume>
    <prism:number>3</prism:number>
    <prism:startingPage>100</prism:startingPage>
    <prism:endingPage>110</prism:endingPage>
  </bib:Article>
</rdf:RDF>
`;

describe("parseZoteroRdf", () => {
  it.effect("reads a Zotero RDF export into a record", () =>
    Effect.gen(function* () {
      const outcomes = yield* Zotero.parseZoteroRdf(ZOTERO_RDF, { source: "csl-json" });
      expect(outcomes.length).toBe(1);
      const record = expectParsed(expectAt(outcomes, 0));
      expect(record.type).toBe("article-journal");
      expect(record.title).toBe("An example article");
      expect(record.identifiers.doi).toBe(doi);
      expect(record.author?.[0]?.family).toBe("Doe");
      expect(record.author?.[0]?.given).toBe("Jane");
      expect(record.issued).toEqual({ "date-parts": [[2013]] });
      expect(record.publisher).toBe("Example Press");
      expect(record["container-title"]).toBe("Journal of Examples");
      expect(record.volume).toBe("12");
      expect(record.issue).toBe("3");
      expect(record.page).toBe("100-110");
      expect(record.provenance).toEqual({ source: "csl-json" });
    }),
  );

  it.effect("skips an item with no identifier in import mode and keeps it in lenient", () =>
    Effect.gen(function* () {
      const noId = ZOTERO_RDF.replace(
        "<dc:identifier>10.1038/nature12373</dc:identifier>",
        "",
      ).replace(
        'rdf:about="https://doi.org/10.1038/nature12373"',
        'rdf:about="https://example.org/item"',
      );
      expect(yield* Zotero.parseZoteroRdf(noId, { source: "csl-json" })).toEqual([
        { outcome: "skipped", reason: "no-identifier", position: Option.none() },
      ]);
      const lenient = yield* Zotero.parseZoteroRdf(noId, { source: "csl-json", mode: "lenient" });
      expect(expectAt(lenient, 0).outcome).toBe("parsed");
    }),
  );

  it.effect("reports malformed XML as one malformed outcome", () =>
    Effect.gen(function* () {
      expect(yield* Zotero.parseZoteroRdf("<rdf:RDF", { source: "csl-json" })).toEqual([
        { outcome: "skipped", reason: "malformed", position: Option.none() },
      ]);
    }),
  );

  it.effect("reports input over the cap as one too-large outcome", () =>
    Effect.gen(function* () {
      expect(
        yield* Zotero.parseZoteroRdf(ZOTERO_RDF, { source: "csl-json", maxInputLength: 10 }),
      ).toEqual([{ outcome: "skipped", reason: "too-large", position: Option.none() }]);
    }),
  );
});

describe("toZoteroRdf", () => {
  const record: BiblioRecord = {
    type: "article-journal",
    title: "An example article",
    "container-title": "Journal of Examples",
    publisher: "Example Press",
    volume: "12",
    issue: "3",
    page: "100-110",
    issued: { "date-parts": [[2013]] },
    author: [{ family: "Doe", given: "Jane" }],
    identifiers: { doi },
    provenance: { source: "manual" },
  };

  it.effect("serialises a record as a bib: item and reads it back", () =>
    Effect.gen(function* () {
      const rdfXml = yield* Zotero.toZoteroRdf([record]);
      expect(rdfXml).toContain("bib:Article");
      expect(rdfXml).toContain("journalArticle");
      expect(rdfXml).toContain("An example article");
      expect(rdfXml).toContain(`https://doi.org/${doi}`);

      const outcomes = yield* Zotero.parseZoteroRdf(rdfXml, { source: "csl-json" });
      expect(outcomes.length).toBe(1);
      const parsed = expectParsed(expectAt(outcomes, 0));
      expect(parsed.type).toBe("article-journal");
      expect(parsed.title).toBe("An example article");
      expect(parsed.identifiers.doi).toBe(doi);
      expect(parsed.author?.[0]?.family).toBe("Doe");
      expect(parsed.page).toBe("100-110");
      expect(parsed["container-title"]).toBe("Journal of Examples");
    }),
  );

  it("maps the record to Zotero quads with a bib: class per item type", () => {
    const book: BiblioRecord = {
      type: "book",
      title: "B",
      identifiers: { doi },
      provenance: { source: "manual" },
    };
    const quads = Zotero.recordToZoteroQuads(book);
    const types = quads
      .filter((quad) => quad.predicate.value === "http://www.w3.org/1999/02/22-rdf-syntax-ns#type")
      .flatMap((quad) => (Term.isNamedNode(quad.object) ? [quad.object.value] : []));
    expect(types).toContain("http://purl.org/net/biblio#Book");
  });
});
