/**
 * Unit tests for the `./Xml` entry: EndNote XML (`parseEndnoteXml`), MODS
 * (`parseMods`), the dispatcher and `detectXmlFormat`.
 *
 * @module tests/unit/biblio-xml
 */

import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { assert, describe, expect } from "vite-plus/test";
import type { ParseOutcome } from "@thomasfosterau/effect-bib/Parse";
import {
  detectXmlFormat,
  parseBibliographicXml,
  parseEndnoteXml,
  parseMods,
} from "@thomasfosterau/effect-bib/Xml";

/** Narrows the outcome at `index` to its parsed record, failing the test otherwise. */
function expectParsed(outcomes: readonly ParseOutcome[], index: number) {
  const outcome = outcomes[index];
  if (outcome?.outcome !== "parsed") assert.fail(`expected a parsed outcome at ${index}`);
  return outcome.record;
}

/** The outcome kinds, skipped ones by reason. */
const kinds = (outcomes: readonly ParseOutcome[]): ReadonlyArray<string> =>
  outcomes.map((outcome) => (outcome.outcome === "parsed" ? "parsed" : outcome.reason));

const styled = (text: string) => `<style face="normal" font="default" size="100%">${text}</style>`;

const ENDNOTE = `<?xml version="1.0" encoding="UTF-8" ?>
<xml><records>
<record>
  <database name="Library.enl" path="/Users/me/Library.enl">Library.enl</database>
  <source-app name="EndNote" version="20.0">EndNote</source-app>
  <rec-number>7</rec-number>
  <ref-type name="Journal Article">17</ref-type>
  <contributors><authors>
    <author>${styled("Doe, John")}</author>
    <author>${styled("Smith, Ann B.")}</author>
  </authors></contributors>
  <titles>
    <title>${styled("A study of &amp; about things")}</title>
    <secondary-title>${styled("Journal of Things")}</secondary-title>
  </titles>
  <periodical><full-title>J. Things</full-title></periodical>
  <pages>${styled("123-145")}</pages>
  <volume>${styled("12")}</volume>
  <number>${styled("3")}</number>
  <dates><year>${styled("2019")}</year><pub-dates><date>Aug</date></pub-dates></dates>
  <isbn>${styled("1234-5679")}</isbn>
  <electronic-resource-num>${styled("https://doi.org/10.1000/XYZ123")}</electronic-resource-num>
  <label>doe2019</label>
</record>
<record>
  <rec-number>8</rec-number>
  <ref-type name="Edited Book">28</ref-type>
  <contributors><authors><author>Roe, Richard</author></authors></contributors>
  <titles><title>Collected Essays</title></titles>
  <dates><year>c. 2015</year></dates>
  <publisher>Harper</publisher>
  <isbn>0-06-231609-5 (pbk.); 1234-5679</isbn>
</record>
<record>
  <rec-number>9</rec-number>
  <ref-type name="Book Section">5</ref-type>
  <contributors>
    <authors><author>Poe, Edgar</author></authors>
    <secondary-authors><author>Roe, Richard</author></secondary-authors>
  </contributors>
  <titles><title>An Essay</title><secondary-title>Collected Essays</secondary-title></titles>
  <isbn>9780062316097</isbn>
</record>
</records></xml>`;

describe("parseEndnoteXml", () => {
  it.effect("maps an EndNote journal article, its styled text unwrapped", () =>
    Effect.gen(function* () {
      const outcomes = yield* parseEndnoteXml(ENDNOTE);
      expect(kinds(outcomes)).toEqual(["parsed", "parsed", "parsed"]);
      expect(expectParsed(outcomes, 0)).toMatchObject({
        type: "article-journal",
        id: "doe2019",
        "citation-key": "doe2019",
        title: "A study of & about things",
        "container-title": "Journal of Things",
        volume: "12",
        issue: "3",
        page: "123-145",
        issued: { "date-parts": [[2019]] },
        author: [
          { family: "Doe", given: "John" },
          { family: "Smith", given: "Ann B." },
        ],
        identifiers: { issn: "1234-5679", doi: "10.1000/xyz123" },
        provenance: { source: "endnote-xml" },
      });
    }),
  );

  it.effect("reads an edited book's authors as its editors and splits a shared ISBN field", () =>
    Effect.gen(function* () {
      const record = expectParsed(yield* parseEndnoteXml(ENDNOTE), 1);
      expect(record).toMatchObject({
        type: "book",
        id: "8",
        publisher: "Harper",
        issued: { "date-parts": [[2015]] },
        editor: [{ family: "Roe", given: "Richard" }],
        identifiers: { isbn: "9780062316097", issn: "1234-5679" },
      });
      expect(record.author).toBeUndefined();
    }),
  );

  it.effect("reads a book section's secondary authors as editors of its container", () =>
    Effect.gen(function* () {
      expect(expectParsed(yield* parseEndnoteXml(ENDNOTE), 2)).toMatchObject({
        type: "chapter",
        "container-title": "Collected Essays",
        author: [{ family: "Poe", given: "Edgar" }],
        editor: [{ family: "Roe", given: "Richard" }],
      });
    }),
  );

  it.effect("applies the import policy, or keeps every record in lenient mode", () =>
    Effect.gen(function* () {
      const xml = `<xml><records>
        <record><titles><title>No identifier</title></titles></record>
        <record><isbn>9780062316097</isbn></record>
      </records></xml>`;
      expect(kinds(yield* parseEndnoteXml(xml))).toEqual(["no-identifier", "no-title"]);
      const lenient = yield* parseEndnoteXml(xml, { mode: "lenient" });
      expect(kinds(lenient)).toEqual(["parsed", "parsed"]);
      expect(expectParsed(lenient, 0).type).toBe("document");
    }),
  );

  it.effect("keeps the records before a fault and ends with one malformed outcome", () =>
    Effect.gen(function* () {
      const broken = `<xml><records><record><titles><title>Kept</title></titles><isbn>9780062316097</isbn></record><record><title>Cut`;
      expect(kinds(yield* parseEndnoteXml(broken))).toEqual(["parsed", "malformed"]);
      expect(kinds(yield* parseEndnoteXml("not xml at all"))).toEqual(["malformed"]);
      expect(yield* parseEndnoteXml("<xml><records/></xml>")).toEqual([]);
    }),
  );

  it.effect("never expands an entity: a DOCTYPE that declares one is malformed", () =>
    Effect.gen(function* () {
      const xxe = `<?xml version="1.0"?>
<!DOCTYPE xml [<!ENTITY secret SYSTEM "file:///etc/passwd">]>
<xml><records><record><titles><title>&secret;</title></titles><isbn>9780062316097</isbn></record></records></xml>`;
      expect(kinds(yield* parseEndnoteXml(xxe))).toEqual(["malformed"]);
    }),
  );

  it.effect("bounds the input and the record count", () =>
    Effect.gen(function* () {
      expect(kinds(yield* parseEndnoteXml(ENDNOTE, { maxInputLength: 100 }))).toEqual([
        "too-large",
      ]);
      expect(kinds(yield* parseEndnoteXml(ENDNOTE, { maxRecords: 2 }))).toEqual([
        "parsed",
        "parsed",
        "truncated",
      ]);
    }),
  );
});

const MODS = `<?xml version="1.0"?>
<modsCollection xmlns="http://www.loc.gov/mods/v3" xmlns:xlink="http://www.w3.org/1999/xlink">
  <mods ID="doe2019">
    <titleInfo><nonSort>The</nonSort><title>Study of Things</title><subTitle>A Survey</subTitle></titleInfo>
    <titleInfo type="abbreviated"><title>Things</title></titleInfo>
    <name type="personal">
      <namePart type="family">Doe</namePart><namePart type="given">John</namePart>
      <role><roleTerm type="code" authority="marcrelator">aut</roleTerm></role>
    </name>
    <name type="personal"><namePart>Smith, Ann</namePart></name>
    <name type="personal">
      <namePart type="family">Eddy</namePart><namePart type="given">Ed</namePart>
      <role><roleTerm type="text">editor</roleTerm></role>
    </name>
    <name type="personal">
      <namePart>Ill Ustrator</namePart>
      <role><roleTerm type="text">illustrator</roleTerm></role>
    </name>
    <typeOfResource>text</typeOfResource>
    <relatedItem type="host">
      <titleInfo><title>Journal of Things</title></titleInfo>
      <originInfo><issuance>continuing</issuance></originInfo>
      <genre authority="marcgt">periodical</genre>
      <identifier type="issn">1234-5679</identifier>
      <part>
        <detail type="volume"><number>12</number></detail>
        <detail type="issue"><number>3</number></detail>
        <extent unit="pages"><start>123</start><end>145</end></extent>
        <date>2019-08</date>
      </part>
    </relatedItem>
    <identifier type="doi">10.1000/xyz123</identifier>
    <identifier type="pmid">31452104</identifier>
  </mods>
  <mods>
    <titleInfo><title>An Essay</title></titleInfo>
    <name type="corporate"><namePart>The Study Group</namePart></name>
    <relatedItem type="host">
      <titleInfo><title>Collected Essays</title></titleInfo>
      <genre>book</genre>
      <originInfo><publisher>Harper</publisher><dateIssued>2015</dateIssued></originInfo>
      <identifier type="isbn">0-06-231609-5</identifier>
      <part><extent unit="page"><list>10-20</list></extent></part>
    </relatedItem>
    <recordInfo><recordIdentifier>essay-1</recordIdentifier></recordInfo>
  </mods>
  <mods>
    <titleInfo><title>Sapiens</title></titleInfo>
    <genre>Book</genre>
    <originInfo><issuance>monographic</issuance><copyrightDate>c2014</copyrightDate></originInfo>
    <identifier type="isbn">9780062316097</identifier>
  </mods>
</modsCollection>`;

describe("parseMods", () => {
  it.effect("maps a journal article in a serial host", () =>
    Effect.gen(function* () {
      const outcomes = yield* parseMods(MODS);
      expect(kinds(outcomes)).toEqual(["parsed", "parsed", "parsed"]);
      const record = expectParsed(outcomes, 0);
      expect(record).toMatchObject({
        type: "article-journal",
        id: "doe2019",
        "citation-key": "doe2019",
        title: "The Study of Things: A Survey",
        "container-title": "Journal of Things",
        volume: "12",
        issue: "3",
        page: "123-145",
        issued: { "date-parts": [[2019]] },
        author: [
          { family: "Doe", given: "John" },
          { family: "Smith", given: "Ann" },
        ],
        editor: [{ family: "Eddy", given: "Ed" }],
        identifiers: { issn: "1234-5679", doi: "10.1000/xyz123", pmid: "31452104" },
        provenance: { source: "mods" },
      });
      expect(record.author).toHaveLength(2);
    }),
  );

  it.effect("maps a chapter in a book host, with a corporate author and a page list", () =>
    Effect.gen(function* () {
      expect(expectParsed(yield* parseMods(MODS), 1)).toMatchObject({
        type: "chapter",
        id: "essay-1",
        title: "An Essay",
        "container-title": "Collected Essays",
        publisher: "Harper",
        page: "10-20",
        issued: { "date-parts": [[2015]] },
        author: [{ literal: "The Study Group" }],
        identifiers: { isbn: "9780062316097" },
      });
    }),
  );

  it.effect("takes a known genre case-insensitively, and falls back to the copyright date", () =>
    Effect.gen(function* () {
      expect(expectParsed(yield* parseMods(MODS), 2)).toMatchObject({
        type: "book",
        issued: { "date-parts": [[2014]] },
      });
    }),
  );

  it.effect("reads a lone prefixed <mods> root, typed by issuance", () =>
    Effect.gen(function* () {
      const single = `<mods:mods xmlns:mods="http://www.loc.gov/mods/v3">
        <mods:titleInfo><mods:title>Sapiens</mods:title></mods:titleInfo>
        <mods:originInfo><mods:issuance>monographic</mods:issuance></mods:originInfo>
        <mods:identifier type="ISBN">9780062316097</mods:identifier>
      </mods:mods>`;
      expect(expectParsed(yield* parseMods(single), 0)).toMatchObject({
        type: "book",
        title: "Sapiens",
        identifiers: { isbn: "9780062316097" },
      });
    }),
  );

  it.effect(
    "leaves an untyped record's type to its identifier, and reads a start-only extent",
    () =>
      Effect.gen(function* () {
        const untyped = `<mods xmlns="http://www.loc.gov/mods/v3"><titleInfo type="alternative"><title>Only</title></titleInfo><identifier type="doi">10.1000/abc</identifier><part><extent unit="pages"><start>e123</start></extent></part></mods>`;
        expect(expectParsed(yield* parseMods(untyped), 0)).toMatchObject({
          type: "article-journal",
          title: "Only",
          page: "e123",
        });
      }),
  );

  it.effect("ends a document that is not namespace-well-formed with one malformed outcome", () =>
    Effect.gen(function* () {
      expect(kinds(yield* parseMods("<x:mods><x:titleInfo/></x:mods>"))).toEqual(["malformed"]);
      expect(yield* parseMods("<modsCollection/>")).toEqual([]);
    }),
  );
});

describe("parseBibliographicXml", () => {
  it.effect("dispatches on the format", () =>
    Effect.gen(function* () {
      expect(expectParsed(yield* parseBibliographicXml(MODS, "mods"), 0).provenance).toEqual({
        source: "mods",
      });
      expect(
        expectParsed(yield* parseBibliographicXml(ENDNOTE, "endnote-xml"), 0).provenance,
      ).toEqual({ source: "endnote-xml" });
    }),
  );
});

describe("detectXmlFormat", () => {
  it("recognises each root after the prolog, and nothing else", () => {
    expect(detectXmlFormat(ENDNOTE)).toEqual(Option.some("endnote-xml"));
    expect(detectXmlFormat(MODS)).toEqual(Option.some("mods"));
    expect(detectXmlFormat("<!-- note --><mods:modsCollection>")).toEqual(Option.some("mods"));
    expect(detectXmlFormat("<xml><other/></xml>")).toEqual(Option.none());
    expect(detectXmlFormat("<rss/>")).toEqual(Option.none());
    expect(detectXmlFormat("plain text")).toEqual(Option.none());
  });
});
