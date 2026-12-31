import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { describe, expect } from "vite-plus/test";
import { CslStyle } from "@thomasfosterau/effect-bib/Csl";
import { readEmbeddedMetadata } from "@thomasfosterau/effect-bib/Embedded";
import { type ImportFormat, parseBibliographicFile } from "@thomasfosterau/effect-bib/Parse";
import { fromCslJson } from "@thomasfosterau/effect-bib/Record";
import { apaStyle, renderCitations, renderReference } from "@thomasfosterau/effect-bib/Render";
import { parseBibliographicXml } from "../src/Xml.ts";
import { parseCff } from "../src/yaml/cff.ts";
import { parseHayagriva, toHayagriva } from "../src/yaml/hayagriva.ts";
import { failingSeeds } from "./fuzz.ts";

type Samples = Array.NonEmptyReadonlyArray<string>;

const FILES: ReadonlyArray<readonly [ImportFormat, Samples]> = [
  [
    "bibtex",
    [
      `@string{j = "Jour"}\n@article{k, author = {von Neumann, John and {\\"O}ller, J{\\'e}r{\\^o}me and others}, title = {A {B}ook of \\LaTeX\\ \\emph{x} $\\alpha^2$ -- y}, journal = j # " x", year = 2001, month = jan, pages = {1--2}, doi = {10.1/x_y}, crossref = {p}}\n@comment{x}\n@book(p, title = "Q", date = {2001-03/2002~}, xdata={z})`,
    ],
  ],
  [
    "ris",
    [
      "TY  - JOUR\r\nTI  - Sapiens\nAU  - Doe, J\nPY  - 2001/02/03/x\nSN  - 9780062316097\nDO  - 10.1/x\nAB  - x\n y\nER  - \nTY  - BOOK\nT1  - z\nER  -",
    ],
  ],
  [
    "medline",
    [
      "PMID- 123\nTI  - A title\n      cont\nFAU - Doe, J\nDP  - 2001 Jan 3\nLID - 10.1/x [doi]\n\nPMID- 4\nTI  - b\n",
    ],
  ],
  ["refer", ["%0 Book\n%A Doe, J\n%T Title\n%D 2001\n%@ 9780062316097\n\n%0 X\n%T y\n"]],
  ["csv", ['Title,Author,ISBN13,Year\n"A ""b"", c","Doe, J",="9780062316097",2001\nx,y,,\n']],
  [
    "csl-yaml",
    [
      "---\nreferences:\n- id: a\n  type: book\n  title: 'It''s'\n  author:\n  - {family: X, given: Y}\n  issued: {date-parts: [[2001, 2]]}\n  abstract: |\n    foo\n    bar\n...\n",
    ],
  ],
  [
    "zotero-json",
    [
      '[{"id":"a","type":"book","title":"T <i>x</i>","author":[{"family":"D","given":"J"}],"issued":{"date-parts":[["2001",2]]},"ISBN":"9780062316097"}]',
    ],
  ],
];
const XML: Samples = [
  '<xml><records><record><ref-type name="Book">6</ref-type><contributors><authors><author><style>Doe, J</style></author></authors></contributors><titles><title>T</title></titles><dates><year>2001</year></dates></record></records></xml>',
  '<modsCollection xmlns="http://www.loc.gov/mods/v3"><mods ID="a"><titleInfo><nonSort>The</nonSort><title>T</title></titleInfo><name type="personal"><namePart type="family">D</namePart></name><originInfo><dateIssued encoding="w3cdtf">2001-02</dateIssued></originInfo></mods></modsCollection>',
];
const CFF: Samples = [
  'cff-version: 1.2.0\ntitle: X\nauthors:\n  - family-names: D\n    given-names: J\ndate-released: 2021-08-11\nreferences:\n  - type: book\n    title: "q: z"\n',
];
const HAYAGRIVA: Samples = [
  'a:\n  type: Article\n  title: { value: "The {DNA} of $x$", short: D }\n  author: ["von Doe, Jr, J", UNICEF]\n  date: ~2011-11\n  serial-number: { doi: 10.1/x, arxiv: 1906.00350 }\n  affiliated:\n    - { role: translator, names: "A, B" }\n  parent: &p\n    type: Periodical\n    title: P\n    volume: 1-2\nb: { type: book, url: { value: "https://a.b/", date: 2020 }, parent: [*p, { type: original }] }\n',
];
const PAGES: Samples = [
  '<html><head><title>T</title><meta name="citation_title" content="A &amp; B"><meta name="DC.date" content="2001"><script type="application/ld+json">{"@type":"Book","name":"n","author":[{"name":"q"}]}</script><span class="Z3988" title="ctx_ver=Z39.88-2004&rft.title=x%20y"></span></head></html>',
];

const STYLES: Samples = [
  `<style class="note"><info><id>a</id></info><locale xml:lang="en"><terms><term name="et-al">&amp;c.</term></terms></locale><macro name="m"><names variable="author editor"><name and="symbol" initialize-with=". " et-al-min="2" et-al-use-first="1"/><label form="short" prefix=" ("/><substitute><text variable="title" quotes="true"/></substitute></names></macro><citation collapse="year-suffix" disambiguate-add-names="true" disambiguate-add-year-suffix="true"><sort><key macro="m" names-min="1"/><key variable="issued" sort="descending"/></sort><layout prefix="(" suffix=")." delimiter="; "><choose><if position="ibid-with-locator"><text term="ibid"/></if><else-if type="book" match="none"><text macro="m"/></else-if><else><group delimiter=", "><text macro="m" font-style="italic"/><date variable="issued" form="text" date-parts="year"/><number variable="edition" form="ordinal"/></group></else></choose></layout></citation><bibliography second-field-align="flush"><layout><text variable="citation-number" suffix=". "/><text macro="m" text-case="title"/></layout></bibliography></style>`,
];
const CITED = [
  fromCslJson({
    type: "book",
    title: "A <i>title</i>: “x”",
    author: [{ family: "de la Doe", given: "Jean-Luc" }, { literal: "UN" }],
    edition: "2nd",
    issued: { "date-parts": [[2001, 2], [2002]] },
  }),
  fromCslJson({ type: "chapter", editor: [{ family: "Doe" }], issued: { "date-parts": [[2001]] } }),
];

/** Reads every entry and renders each record it gave. */
const readAndRender = (format: ImportFormat) => (text: string) =>
  Effect.sync(() => {
    Array.forEach(parseBibliographicFile(text, format, { mode: "lenient" }), (entry) => {
      if (entry.outcome === "parsed") renderReference(entry.record, { style: apaStyle });
    });
    return true;
  });

describe("mutated files", () => {
  it.effect.each(FILES)("%s", ([format, samples]) =>
    Effect.gen(function* () {
      expect(yield* failingSeeds(samples, readAndRender(format))).toEqual([]);
    }),
  );
  it.effect.each(["endnote-xml", "mods"] as const)("%s", (format) =>
    Effect.gen(function* () {
      expect(
        yield* failingSeeds(XML, (text: string) =>
          Effect.as(parseBibliographicXml(text, format, { mode: "lenient" }), true),
        ),
      ).toEqual([]);
    }),
  );
  it.effect("CITATION.cff", () =>
    Effect.gen(function* () {
      expect(
        yield* failingSeeds(CFF, (text: string) =>
          Effect.sync(() => globalThis.Array.isArray(parseCff(text))),
        ),
      ).toEqual([]);
    }),
  );
  it.effect("Hayagriva", () =>
    Effect.gen(function* () {
      expect(
        yield* failingSeeds(HAYAGRIVA, (text: string) =>
          Effect.sync(() => {
            const outcomes = parseHayagriva(text, { mode: "lenient" });
            const records = outcomes.flatMap((one) =>
              one.outcome === "parsed" ? [one.record] : [],
            );
            // What the writer gives is always one entry per record, whatever was read.
            return (
              parseHayagriva(toHayagriva(records), { mode: "lenient" }).length ===
              Math.max(records.length, 1)
            );
          }),
        ),
      ).toEqual([]);
    }),
  );
  it.effect("metadata embedded in a page", () =>
    Effect.gen(function* () {
      expect(
        yield* failingSeeds(PAGES, (text: string) =>
          Effect.sync(() => {
            readEmbeddedMetadata(text);
            return true;
          }),
        ),
      ).toEqual([]);
    }),
  );
  it.effect("CSL styles", () =>
    Effect.gen(function* () {
      expect(
        yield* failingSeeds(STYLES, (text: string) =>
          CslStyle.fromXml(text).pipe(
            Effect.map(({ citationStyle }) => {
              const cites = [{ id: "0", locator: "1-3" }, { id: "1" }];
              renderCitations(
                [
                  { cites, note: 1 },
                  { cites: [{ id: "0" }], note: 2 },
                ],
                Array.map(CITED, (record, index) => [`${index}`, record] as const),
                { style: citationStyle },
              );
              return true;
            }),
            Effect.catchTag("CslXmlError", () => Effect.succeed(true)),
          ),
        ),
      ).toEqual([]);
    }),
  );
});
