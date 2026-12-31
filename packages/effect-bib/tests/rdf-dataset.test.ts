/**
 * Unit tests for the `./rdf` entry's `BiblioRecord` ↔ `Dataset` mapping:
 * the write mapping, the total lenient read-back, Turtle / JSON-LD
 * round-trips, the import policy, and SHACL validation. No network.
 *
 * @module tests/unit/rdf-dataset
 */

import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { describe, expect } from "vite-plus/test";
import { Term } from "@thomasfosterau/effect-rdf";
import { Turtle } from "@thomasfosterau/effect-rdf/turtle";
import { Dataset, Shacl } from "@thomasfosterau/effect-bib/rdf";
import { decodeDoi, decodeIsbn, decodeOrcid } from "@thomasfosterau/effect-bib/Identifiers";
import type { BiblioRecord } from "@thomasfosterau/effect-bib/Record";
import { expectAt, expectParsed, expectSome } from "./assert.ts";

const doi = expectSome(decodeDoi("10.1038/nature12373"), "a DOI");
const isbn = expectSome(decodeIsbn("978-0-19-953567-5"), "an ISBN");
const orcid = expectSome(decodeOrcid("0000-0002-1825-0097"), "an ORCID");

/** A fully populated journal article record. */
const article: BiblioRecord = {
  type: "article-journal",
  title: "An example article",
  "title-short": "Example",
  abstract: "An abstract.",
  "container-title": "Journal of Examples",
  "container-title-short": "J. Examples",
  publisher: "Example Press",
  volume: "12",
  issue: "3",
  page: "100-110",
  language: "en",
  keyword: "examples",
  genre: "research article",
  edition: "2",
  "number-of-pages": "11",
  URL: "https://example.org/article",
  issued: { "date-parts": [[2013, 5, 17]] },
  author: [{ family: "Doe", given: "Jane", orcid }, { literal: "A Consortium" }],
  editor: [{ family: "Roe", given: "Richard" }],
  identifiers: { doi },
  provenance: { source: "manual" },
};

const skippedWith = (
  reason: "malformed" | "too-large" | "no-title" | "no-identifier" | "truncated",
) => ({
  outcome: "skipped" as const,
  reason,
  position: Option.none(),
});

describe("recordToDataset / recordFromDataset", () => {
  it("round-trips a full record through a dataset", () => {
    const dataset = Dataset.recordToDataset(article);
    const subjects = Dataset.recordSubjects(dataset);
    expect(subjects.length).toBe(1);
    const record = expectSome(
      Dataset.recordFromDataset(dataset, expectAt(subjects, 0), "csl-json"),
      "a record",
    );
    expect(record.type).toBe("article-journal");
    expect(record.title).toBe("An example article");
    expect(record["title-short"]).toBe("Example");
    expect(record.abstract).toBe("An abstract.");
    expect(record["container-title"]).toBe("Journal of Examples");
    expect(record.publisher).toBe("Example Press");
    expect(record.volume).toBe("12");
    expect(record.issue).toBe("3");
    expect(record.page).toBe("100-110");
    expect(record.language).toBe("en");
    expect(record.keyword).toBe("examples");
    expect(record.edition).toBe("2");
    expect(record["number-of-pages"]).toBe("11");
    expect(record.issued).toEqual({ "date-parts": [[2013]] });
    expect(record.identifiers.doi).toBe(doi);
    expect(record.author?.length).toBe(2);
    expect(record.author?.[0]?.family).toBe("Doe");
    expect(record.author?.[0]?.given).toBe("Jane");
    expect(record.author?.[0]?.orcid).toBe(orcid);
    expect(record.author?.[1]?.literal).toBe("A Consortium");
    expect(record.editor?.[0]?.family).toBe("Roe");
    expect(record.provenance).toEqual({ source: "csl-json" });
  });

  it("describes the record at its DOI IRI", () => {
    const dataset = Dataset.recordToDataset(article);
    const subject = expectAt(Dataset.recordSubjects(dataset), 0, "a subject");
    expect(Term.isNamedNode(subject) ? subject.value : "").toBe(`https://doi.org/${doi}`);
  });

  it("describes a record with no DOI or URL at a blank node", () => {
    const record: BiblioRecord = {
      type: "book",
      title: "A Book",
      identifiers: { isbn },
      provenance: { source: "manual" },
    };
    const subject = Dataset.recordSubjects(Dataset.recordToDataset(record))[0];
    expect(subject?._tag).toBe("BlankNode");
  });

  it.effect("maps CSL item types to their RDF classes and back", () =>
    Effect.gen(function* () {
      const cases: ReadonlyArray<readonly [BiblioRecord["type"], string]> = [
        ["article-journal", "ScholarlyArticle"],
        ["book", "Book"],
        ["chapter", "Chapter"],
        ["thesis", "Thesis"],
        ["webpage", "WebPage"],
        ["document", "CreativeWork"],
      ];
      yield* Effect.forEach(
        cases,
        ([type, schemaClass]) =>
          Effect.gen(function* () {
            const record: BiblioRecord = {
              type,
              title: "T",
              identifiers: { doi },
              provenance: { source: "manual" },
            };
            const dataset = Dataset.recordToDataset(record);
            const turtle = yield* Dataset.toTurtle([record]);
            expect(turtle).toContain(`schema:${schemaClass}`);
            const back = expectSome(
              Dataset.recordFromDataset(
                dataset,
                expectAt(Dataset.recordSubjects(dataset), 0),
                "manual",
              ),
              "a record",
            );
            expect(back.type).toBe(type);
          }),
        { concurrency: 1 },
      );
    }),
  );

  it.effect("reads the type from a z:itemType literal when no class matches", () =>
    Effect.gen(function* () {
      const turtle = `
        @prefix z: <http://www.zotero.org/namespaces/export#> .
        @prefix dc: <http://purl.org/dc/elements/1.1/> .
        <https://example.org/item> z:itemType "bookSection" ; dc:title "A Chapter" ;
          dc:identifier "10.1038/nature12373" .
      `;
      const outcomes = yield* Dataset.fromTurtle(turtle, { source: "csl-json" });
      expect(outcomes.length).toBe(1);
      expect(expectParsed(expectAt(outcomes, 0)).type).toBe("chapter");
    }),
  );

  it.effect("reads the DOI from the subject IRI when no identifier predicate is present", () =>
    Effect.gen(function* () {
      const turtle = `
        @prefix schema: <https://schema.org/> .
        <https://doi.org/10.1038/nature12373> a schema:Dataset ; schema:name "No id predicate" .
      `;
      const outcomes = yield* Dataset.fromTurtle(turtle, { source: "csl-json", mode: "lenient" });
      expect(expectParsed(expectAt(outcomes, 0)).identifiers.doi).toBe(doi);
    }),
  );

  it.effect("reads the page range from prism:startingPage / prism:endingPage", () =>
    Effect.gen(function* () {
      const turtle = `
        @prefix schema: <https://schema.org/> .
        @prefix prism: <http://prismstandard.org/namespaces/basic/2.0/> .
        <https://example.org/x> a schema:Dataset ; schema:name "Paged" ;
          prism:startingPage "5" ; prism:endingPage "9" ;
          schema:identifier "10.1038/nature12373" .
      `;
      const outcomes = yield* Dataset.fromTurtle(turtle, { source: "csl-json" });
      expect(expectParsed(expectAt(outcomes, 0)).page).toBe("5-9");
    }),
  );

  it.effect("reads a literal author through parsePersonName", () =>
    Effect.gen(function* () {
      const turtle = `
        @prefix schema: <https://schema.org/> .
        <https://example.org/x> a schema:Dataset ; schema:name "T" ;
          schema:author "Doe, Jane" ; schema:identifier "10.1038/nature12373" .
      `;
      const outcomes = yield* Dataset.fromTurtle(turtle, { source: "csl-json" });
      const record = expectParsed(expectAt(outcomes, 0));
      expect(record.author?.[0]?.family).toBe("Doe");
      expect(record.author?.[0]?.given).toBe("Jane");
    }),
  );

  it.effect("reads prefixed PMID / PMCID / arXiv identifiers", () =>
    Effect.gen(function* () {
      const turtle = `
        @prefix schema: <https://schema.org/> .
        @prefix dcterms: <http://purl.org/dc/terms/> .
        <https://example.org/x> a schema:Dataset ; schema:name "T" ;
          schema:identifier "10.1038/nature12373" ;
          dcterms:identifier "PMID: 12345678" , "PMCID: PMC12345" , "arXiv: 2301.00001" .
      `;
      const outcomes = yield* Dataset.fromTurtle(turtle, { source: "csl-json" });
      const record = expectParsed(expectAt(outcomes, 0));
      expect(record.identifiers.pmid).toBe("12345678");
      expect(record.identifiers.pmcid).toBe("PMC12345");
      expect(record.identifiers.arxiv).toBe("2301.00001");
    }),
  );

  it.effect("reads a literal publisher object", () =>
    Effect.gen(function* () {
      const turtle = `
        @prefix schema: <https://schema.org/> .
        <https://example.org/x> a schema:Dataset ; schema:name "T" ;
          schema:identifier "10.1038/nature12373" ; schema:publisher "Literal Press" .
      `;
      const outcomes = yield* Dataset.fromTurtle(turtle, { source: "csl-json" });
      expect(expectParsed(expectAt(outcomes, 0)).publisher).toBe("Literal Press");
    }),
  );

  it.effect("writes a raw CSL date as an xsd:date lexical form", () =>
    Effect.gen(function* () {
      const record: BiblioRecord = {
        type: "book",
        title: "B",
        issued: { raw: "2013-05" },
        identifiers: { doi },
        provenance: { source: "manual" },
      };
      const turtle = yield* Dataset.toTurtle([record]);
      expect(turtle).toContain('"2013-05"');
      const outcomes = yield* Dataset.fromTurtle(turtle, { source: "csl-json", mode: "lenient" });
      expect(expectParsed(expectAt(outcomes, 0)).issued).toEqual({ "date-parts": [[2013]] });
    }),
  );

  it.effect("drops a described subject that yields no record", () =>
    Effect.gen(function* () {
      const turtle = `
        @prefix z: <http://www.zotero.org/namespaces/export#> .
        <https://example.org/x> z:itemType "book" .
      `;
      expect(yield* Dataset.fromTurtle(turtle, { source: "csl-json" })).toEqual([]);
    }),
  );

  it.effect("finds no record subject in a dataset that describes none", () =>
    Effect.gen(function* () {
      const parsed = yield* Turtle.parse("@prefix ex: <http://example.org/> . ex:a ex:b ex:c .");
      expect(Dataset.recordSubjects(parsed.dataset)).toEqual([]);
      expect(Dataset.recordsFromDataset(parsed.dataset, { source: "manual" })).toEqual([]);
    }),
  );
});

describe("Turtle / JSON-LD documents", () => {
  it.effect("round-trips records through Turtle", () =>
    Effect.gen(function* () {
      const turtle = yield* Dataset.toTurtle([article]);
      expect(turtle).toContain("schema:Dataset");
      expect(turtle).toContain("dcterms:title");
      const outcomes = yield* Dataset.fromTurtle(turtle, { source: "csl-json", mode: "lenient" });
      const record = expectParsed(expectAt(outcomes, 0));
      expect(record.title).toBe("An example article");
      expect(record.identifiers.doi).toBe(doi);
      expect(record.type).toBe("article-journal");
    }),
  );

  it.effect("round-trips records through JSON-LD with the bibliographic context", () =>
    Effect.gen(function* () {
      const jsonLd = yield* Dataset.toJsonLd([article]);
      const parsed = yield* Schema.decodeEffect(
        Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
      )(jsonLd);
      const context = Array.isArray(parsed["@context"]) ? parsed["@context"] : [parsed["@context"]];
      expect(context).toContainEqual(expect.objectContaining({ schema: "https://schema.org/" }));
      expect(jsonLd).toContain('"schema:Dataset"');
      const outcomes = yield* Dataset.fromJsonLd(jsonLd, { source: "csl-json", mode: "lenient" });
      const record = expectParsed(expectAt(outcomes, 0));
      expect(record.title).toBe("An example article");
      expect(record.author?.find((value) => value.family === "Doe")?.given).toBe("Jane");
    }),
  );

  it.effect("reports malformed Turtle / JSON-LD as one malformed outcome", () =>
    Effect.gen(function* () {
      expect(yield* Dataset.fromTurtle("not turtle {{{", { source: "csl-json" })).toEqual([
        skippedWith("malformed"),
      ]);
      expect(yield* Dataset.fromJsonLd("{ not json", { source: "csl-json" })).toEqual([
        skippedWith("malformed"),
      ]);
    }),
  );

  it.effect("reports input over the cap as one too-large outcome", () =>
    Effect.gen(function* () {
      const outcomes = yield* Dataset.fromTurtle(
        "@prefix ex: <http://example.org/> . ex:a ex:b ex:c .",
        {
          source: "csl-json",
          maxInputLength: 10,
        },
      );
      expect(outcomes).toEqual([skippedWith("too-large")]);
    }),
  );

  it.effect("applies the import policy: no title / no identifier skips", () =>
    Effect.gen(function* () {
      const noId = `
        @prefix schema: <https://schema.org/> .
        <https://example.org/x> a schema:Dataset ; schema:name "No identifier here" .
      `;
      expect(yield* Dataset.fromTurtle(noId, { source: "csl-json" })).toEqual([
        skippedWith("no-identifier"),
      ]);

      const noTitle = `
        @prefix schema: <https://schema.org/> .
        <https://doi.org/10.1038/nature12373> a schema:Dataset ; schema:identifier "10.1038/nature12373" .
      `;
      expect(yield* Dataset.fromTurtle(noTitle, { source: "csl-json" })).toEqual([
        skippedWith("no-title"),
      ]);
    }),
  );

  it.effect("truncates past the record cap", () =>
    Effect.gen(function* () {
      const two = `
        @prefix schema: <https://schema.org/> .
        <https://doi.org/10.1038/nature12373> a schema:Dataset ; schema:name "One" .
        <https://doi.org/10.1038/nature99999> a schema:Dataset ; schema:name "Two" .
      `;
      const outcomes = yield* Dataset.fromTurtle(two, {
        source: "csl-json",
        mode: "lenient",
        maxRecords: 1,
      });
      expect(outcomes.map((outcome) => outcome.outcome)).toEqual(["parsed", "skipped"]);
      expect(outcomes[1]?.outcome === "skipped" && outcomes[1].reason).toBe("truncated");
    }),
  );

  it("maps several records into one dataset, one node each", () => {
    const other: BiblioRecord = {
      type: "book",
      title: "B",
      identifiers: { isbn },
      provenance: { source: "manual" },
    };
    const two = Dataset.recordsToDataset([article, other]);
    expect(Dataset.recordSubjects(two).length).toBe(2);
  });
});

describe("SHACL validation", () => {
  it.effect("conforms a record's dataset to the built-in shapes", () =>
    Effect.gen(function* () {
      expect(yield* Shacl.conformsToShacl(Dataset.recordToDataset(article))).toBe(true);
    }),
  );

  it.effect("reports a dataset without a schema:name as non-conforming", () =>
    Effect.gen(function* () {
      const turtle = `
        @prefix schema: <https://schema.org/> .
        @prefix dcterms: <http://purl.org/dc/terms/> .
        <https://doi.org/10.1038/nature12373> a schema:Dataset ; dcterms:title "Only a title" .
      `;
      const parsed = yield* Turtle.parse(turtle);
      const graph = yield* Shacl.biblioShacl;
      const report = yield* Shacl.validateDataset(parsed.dataset, graph);
      expect(report.conforms).toBe(false);
      expect(yield* Shacl.conformsToShacl(parsed.dataset)).toBe(false);
      expect(yield* Shacl.conformsToShacl(parsed.dataset, graph)).toBe(false);
    }),
  );

  it.effect("parses the built-in shapes and rejects invalid shapes Turtle", () =>
    Effect.gen(function* () {
      expect((yield* Shacl.biblioShacl).shapes.length).toBeGreaterThan(0);
      const exit = yield* Effect.exit(Shacl.parseShacl("not shacl {{{"));
      expect(Exit.isFailure(exit)).toBe(true);
    }),
  );
});
