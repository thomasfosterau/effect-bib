/**
 * Unit, round-trip and hostile-input tests for the Hayagriva reader and
 * writer. The sources are the examples of Hayagriva's file-format reference.
 *
 * @module tests/unit/biblio-hayagriva
 */

import { it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import { assert, describe, expect } from "vite-plus/test";
import { detectFormat } from "@thomasfosterau/effect-bib/Parse";
import { type BiblioRecord, fromCslJson, toCslJson } from "@thomasfosterau/effect-bib/Record";
import { toCslYaml } from "@thomasfosterau/effect-bib/Write";
import {
  detectYamlFormat,
  parseBibliographicYaml,
  parseHayagriva,
  toHayagriva,
} from "@thomasfosterau/effect-bib/Yaml";
import { skipped } from "./assert.ts";

/** The one record of `source`. */
function read(source: string, bibtexMarkup = false): BiblioRecord {
  const [outcome, ...rest] = parseHayagriva(source, { mode: "lenient", bibtexMarkup });
  if (outcome?.outcome !== "parsed" || Array.isReadonlyArrayNonEmpty(rest))
    assert.fail("expected one record");
  return outcome.record;
}

/** The record of an entry with the given field lines. */
const readFields = (...lines: readonly string[]): BiblioRecord =>
  read(["key:", ...lines.map((line) => `  ${line}`)].join("\n"));

/** The arXiv id read from an entry's serial number as YAML `value`. */
const arxiv = (value: string) => readFields(`serial-number: { arxiv: ${value} }`).identifiers.arxiv;

const KINETICS = `kinetics:
    type: Article
    title: Kinetics and luminescence
    author: ["Doan, T. D.", "Tran Thoai, D. B."]
    serial-number:
        doi: "10.1103/PhysRevB.102.165126"
    page-range: 165126-165139
    date: 2020-10-14
    parent:
        type: Periodical
        title: Physical Review B
        volume: 102
        issue: 16
        publisher: American Physical Society
`;

const PLAQUE = `plaque:
    type: Misc
    title: Informational plaque about Jacoby's 1967 photos
    publisher:
        name: Stiftung Reinbeckhallen
        location: Berlin, Germany
    date: 2020
    parent:
        type: Artwork
        date: 1967
        author: Jacoby, Max
        parent:
            type: Anthology
            title: Bleibtreustraße
            parent:
                type: Repository
                title: Landesmuseum
                url: https://example.org/
`;

const WWDC = `wwdc-network:
    type: Article
    author:  ["Mehta, Jiten", "Kinnear, Eric"]
    title: Boost Performance and Security with Modern Networking
    date: 2020-06-26
    parent:
        - type: Conference
          title: World Wide Developer Conference 2020
          organization: Apple Inc.
          location: Mountain View, CA
        - type: Video
          runtime: "00:13:42"
          url: https://developer.apple.com/videos/play/wwdc2020/10111/
`;

const CHAPTER = `gedanken:
    type: Anthos
    title: Gedanken-experiments on sequential machines
    author: Moore, Edward F.
    page-range: 129-153
    parent:
        title: Automata studies
        editor: ["Shannon, C. E.", "McCarthy, J."]
        volume: 34
        date: 1956-04
        serial-number: { isbn: 978-0-691-07916-5 }
        location: Princeton, NJ, USA
        publisher: NBS
        parent:
            type: Anthology
            title: Annals of Mathematics Studies
            volume: 7
`;

const BOOK = `electronic:
    type: Web
    title: Ishkur's Guide to Electronic Music
    serial-number: v2.5
    author: Ishkur
    url: { value: http://www.techno.org/electronic-music-guide/, date: 2020-11-30 }
`;

describe("parseHayagriva on the format's reference examples", () => {
  it("reads an article in a periodical", () => {
    const outcomes = parseHayagriva(KINETICS);
    expect(outcomes).toEqual([
      {
        outcome: "parsed",
        record: {
          type: "article-journal",
          id: "kinetics",
          "citation-key": "kinetics",
          title: "Kinetics and luminescence",
          author: [
            { family: "Doan", given: "T. D." },
            { family: "Tran Thoai", given: "D. B." },
          ],
          "container-title": "Physical Review B",
          volume: "102",
          issue: "16",
          publisher: "American Physical Society",
          page: "165126-165139",
          issued: { "date-parts": [[2020, 10, 14]] },
          identifiers: { doi: "10.1103/physrevb.102.165126" },
          provenance: { source: "hayagriva" },
        },
        position: Option.none(),
      },
    ]);
  });

  it("reads a chapter in a book of a series, its parent's type left out", () => {
    expect(read(CHAPTER)).toMatchObject({
      type: "chapter",
      "container-title": "Automata studies",
      "collection-title": "Annals of Mathematics Studies",
      "collection-number": "7",
      volume: "34",
      editor: [
        { family: "Shannon", given: "C. E." },
        { family: "McCarthy", given: "J." },
      ],
      publisher: "NBS",
      "publisher-place": "Princeton, NJ, USA",
      issued: { "date-parts": [[1956, 4]] },
      identifiers: { isbn: "9780691079165" },
    });
  });

  it("reads a talk at a conference that is also a video", () => {
    expect(read(WWDC)).toMatchObject({
      type: "speech",
      "event-title": "World Wide Developer Conference 2020",
      "event-place": "Mountain View, CA",
      URL: "https://developer.apple.com/videos/play/wwdc2020/10111/",
    });
  });

  it("reads an access date, a bare serial number and a one-word author", () => {
    expect(read(BOOK)).toMatchObject({
      type: "webpage",
      number: "v2.5",
      author: [{ literal: "Ishkur" }],
      URL: "http://www.techno.org/electronic-music-guide/",
      accessed: { "date-parts": [[2020, 11, 30]] },
    });
  });

  it("keeps the parents CSL has no variables for in `extra`", () => {
    const record = read(PLAQUE);
    expect(record).toMatchObject({
      "container-author": [{ family: "Jacoby", given: "Max" }],
      "collection-title": "Bleibtreustraße",
      "publisher-place": "Berlin, Germany",
    });
    expect(record.extra).toEqual({
      "hayagriva.parents": [
        { type: "repository", title: "Landesmuseum", url: "https://example.org/" },
      ],
    });
  });
});

describe("parseHayagriva fields", () => {
  it("reads persons in each form", () => {
    const { author } = readFields(
      "author:",
      "  - Luther King, Jr., Martin",
      "  - UNICEF",
      "  - von der Leyen, Ursula",
      "  - { name: Watkins, given-name: Gloria Jean, alias: bell hooks }",
      "  - { name: Plato }",
      "  - { given-name: No One }",
      "  - [nested]",
    );
    expect(author).toEqual([
      { family: "Luther King", suffix: "Jr.", given: "Martin" },
      { literal: "UNICEF" },
      { family: "Leyen", given: "Ursula", "non-dropping-particle": "von der" },
      { family: "Watkins", given: "Gloria Jean" },
      { family: "Plato" },
      { given: "No One" },
    ]);
  });

  it("maps roles to name variables in any spelling, and keeps the rest", () => {
    const record = readFields(
      "affiliated:",
      "  - { role: CastMember, names: ['Hamilton, Linda'] }",
      "  - { role: executive-producer, names: 'Simon, David' }",
      "  - { role: translator, names: 'A, B' }",
      "  - { role: Translator, names: 'C, D' }",
      "  - { role: foreword, names: 'E, F' }",
      "  - { names: 'G, H' }",
    );
    expect(record.performer).toEqual([{ family: "Hamilton", given: "Linda" }]);
    expect(record["executive-producer"]).toEqual([{ family: "Simon", given: "David" }]);
    expect(record.translator).toHaveLength(2);
    expect(record.extra).toEqual({
      "hayagriva.affiliated": [{ role: "foreword", names: [{ family: "E", given: "F" }] }],
    });
  });

  it.each([
    ["2011", { "date-parts": [[2011]] }],
    ["~2011-11-08", { "date-parts": [[2011, 11, 8]], circa: true }],
    ["0000", { "date-parts": [[-1]] }],
    ["-0044", { "date-parts": [[-45]] }],
    ["800", { "date-parts": [[800]] }],
    ["in press", { literal: "in press" }],
  ])("reads the date %s", (source, expected) => {
    expect(readFields(`date: ${source}`).issued).toEqual(expected);
  });

  it("reads formattable strings, their short form and protected case", () => {
    const source = [
      "key:",
      "  title:",
      '    value: "The {DNA} of \\\\{x\\\\} < $a_{1}$"',
      "    short: DNA",
      "  parent:",
      "    title: { value: Physical Review B, short: Phys. Rev. B, verbatim: true }",
    ].join("\n");
    expect(read(source)).toMatchObject({
      title: "The DNA of {x} < $a_{1}$",
      "title-short": "DNA",
      "container-title": "Physical Review B",
      "container-title-short": "Phys. Rev. B",
    });
    expect(read(source, true)).toMatchObject({
      title: 'The <span class="nocase">DNA</span> of {x} <span class="nocase"><</span> $a_{1}$',
      "container-title": '<span class="nocase">Physical Review B</span>',
    });
  });

  it("reads unbalanced braces as text", () => {
    expect(readFields('title: "a} {b"').title).toBe("a} b");
  });

  it("restores the zeros YAML takes from an unquoted arXiv number", () => {
    expect(arxiv("1906.00350")).toBe("1906.00350");
    expect(arxiv("0704.0010")).toBe("0704.0010");
    expect(arxiv('"hep-th/9901001"')).toBe("hep-th/9901001");
  });

  it("proves identifiers, keeping what fails and other schemes in `extra`", () => {
    const record = readFields(
      'serial-number: { DOI: nonsense, isbn: "9780062316097", pmid: 31452104, version: "1.10", eric: ED1 }',
      "parent: { serial-number: { issn: 2412-3129, doi: 10.1000/parent } }",
    );
    expect(record.identifiers).toEqual({
      isbn: "9780062316097",
      issn: "2412-3129",
      pmid: "31452104",
    });
    expect(record.version).toBe("1.10");
    expect(record.extra).toEqual({
      "hayagriva.serial-number": { doi: "nonsense", eric: "ED1" },
    });
  });

  it("takes an organization for the publisher of a thesis, and for the authority of the rest", () => {
    expect(readFields("type: thesis", "organization: TU Berlin").publisher).toBe("TU Berlin");
    const record = readFields("type: artwork", "organization: Arts Center", "location: Here");
    expect(record).toMatchObject({ authority: "Arts Center", "publisher-place": "Here" });
  });

  it("reads what an entry was first published as", () => {
    const record = readFields(
      "type: book",
      "parent:",
      "  type: original",
      "  title: Der Prozess",
      "  author: Kafka, Franz",
      "  date: 1925",
      "  publisher: { name: Die Schmiede, location: Berlin }",
    );
    expect(record).toMatchObject({
      "original-title": "Der Prozess",
      "original-author": [{ family: "Kafka", given: "Franz" }],
      "original-date": { "date-parts": [[1925]] },
      "original-publisher": "Die Schmiede",
      "original-publisher-place": "Berlin",
    });
    expect(record["container-title"]).toBeUndefined();
  });
});

describe("parseHayagriva on bad input", () => {
  it.each(["a: [", "- a\n- b", "just text", "", "a: { type: book }\na: { type: book }"])(
    "gives one malformed outcome for %j",
    (source) => {
      expect(parseHayagriva(source)).toEqual([skipped("malformed")]);
    },
  );

  it("refuses a long digit run as malformed instead of decoding it in quadratic time", () => {
    const lenient = { mode: "lenient" } as const;
    expect(parseHayagriva(`doe99:\n  title: ${"1".repeat(5000)}x`, lenient)).toEqual([
      skipped("malformed"),
    ]);
    const title = `${"1".repeat(256)}x`;
    const [outcome] = parseHayagriva(`doe99:\n  title: ${title}`, lenient);
    expect(outcome?.outcome).toBe("parsed");
    expect(outcome?.outcome === "parsed" ? outcome.record.title : undefined).toBe(title);
  });

  it("skips one bad entry, and applies the import policy to the rest", () => {
    const source = "a: 1\nb: { type: book }\nc: { type: nonsense, title: T }\n";
    const reasons = (mode: "import" | "lenient") =>
      parseHayagriva(source, { mode }).map((outcome) =>
        outcome.outcome === "skipped" ? outcome.reason : outcome.record.type,
      );
    expect(reasons("import")).toEqual(["malformed", "no-title", "no-identifier"]);
    expect(reasons("lenient")).toEqual(["malformed", "book", "document"]);
  });

  it("applies the record, input and author caps", () => {
    const options = { mode: "lenient", maxRecords: 1 } as const;
    expect(parseHayagriva("a: { title: T }\nb: { title: T }", options)).toEqual([
      expect.objectContaining({ outcome: "parsed" }),
      skipped("truncated"),
    ]);
    expect(parseHayagriva("a: {}", { maxInputLength: 2 })).toEqual([skipped("too-large")]);
    const [one] = parseHayagriva('a: { author: ["A, B", "C, D"] }', {
      mode: "lenient",
      maxAuthors: 1,
    });
    expect(one?.outcome === "parsed" ? one.record.author : []).toHaveLength(1);
  });

  it("bounds parents that aliases multiply at every level", () => {
    const levels = Array.makeBy(20, (level) => {
      const parents = Array.makeBy(20, () => `*p${level}`).join(", ");
      return `p${level + 1}: &p${level + 1} { title: T, parent: [${parents}] }`;
    });
    const outcomes = parseHayagriva(["p0: &p0 { title: T }", ...levels].join("\n"), {
      mode: "lenient",
    });
    expect(outcomes).toHaveLength(21);
    const last = outcomes.at(-1);
    const extra = last?.outcome === "parsed" ? last.record.extra : undefined;
    // Sixteen of each of five levels.
    expect(extra?.["hayagriva.parents"]).toHaveLength(80);
  });
});

describe("detecting Hayagriva", () => {
  it.each([KINETICS, PLAQUE, WWDC, CHAPTER, BOOK, `# mine\n\na: { title: T, type: "Book" }`])(
    "finds it in %#",
    (source) => {
      expect(detectYamlFormat(source)).toEqual(Option.some("hayagriva"));
      expect(detectFormat(source)).toEqual(Option.none());
    },
  );

  it.each([
    toCslYaml([fromCslJson({ id: "a", type: "book", title: "T" })]),
    "references:\n  - id: a\n    type: book\n",
    "- id: a\n  type: book\n",
    "services:\n  web:\n    type: container\n",
    "type: book\n",
  ])("does not find it in %#", (source) => {
    expect(detectYamlFormat(source)).toEqual(Option.none());
  });

  it("dispatches to the reader", () => {
    expect(parseBibliographicYaml(KINETICS, "hayagriva")).toEqual(parseHayagriva(KINETICS));
  });
});

describe("toHayagriva", () => {
  it("leaves out values Hayagriva would reject the file for", () => {
    const written = toHayagriva([
      fromCslJson({
        id: "a b",
        type: "book",
        title: 'A {b} $c$ <span class="nocase">D{</span> <i>e</i>',
        "publisher-place": "Berlin",
        publisher: " ",
        URL: "/relative",
        issued: { "date-parts": [[20_000]] },
        accessed: { "date-parts": [[2020]] },
        language: "English",
        "number-of-pages": "xii, 200",
        "number-of-volumes": "two",
      }),
    ]);
    expect(written).toBe(
      [
        "ab:",
        '  type: "book"',
        '  title: "A \\\\{b\\\\} \\\\$c\\\\$ {D\\\\{} e"',
        '  location: "Berlin"',
        "",
      ].join("\n"),
    );
  });

  it.each([
    [[2020, 2, 29], "2020-02-29"],
    [[1900, 2, 29], "1900-02"],
    [[2021, 4, 31], "2021-04"],
    [[2021, 8, 31], "2021-08-31"],
    [[2021, 13, 1], "2021"],
    [[-45], "-0044"],
  ])("writes the date %j as %s", (parts, expected) => {
    const record = fromCslJson({ id: "a", type: "book", issued: { "date-parts": [parts] } });
    expect(toHayagriva([record])).toContain(`date: "${expected}"`);
  });

  it("writes an integer-like key in its place, and one key per record", () => {
    const records = ["b", "1", "b"].map((id) => fromCslJson({ id, type: "book" }));
    expect(toHayagriva(records).match(/^\S+(?=:)/gm)).toEqual(["b", '"1"', "ba"]);
    expect(toHayagriva([])).toBe("");
  });

  it("writes a name as a mapping only where one string would not read back", () => {
    const names = [
      { family: "Leyen", given: "Ursula", "non-dropping-particle": "von der" },
      { family: "Plato" },
      { family: "Acme, Inc", given: "X" },
      { given: "Teller" },
      { literal: "Smith, Jones" },
    ];
    expect(toHayagriva([fromCslJson({ id: "a", type: "misc", author: names })])).toContain(
      [
        "  author:",
        '  - "von der Leyen, Ursula"',
        '  - name: "Plato"',
        '  - name: "Acme, Inc"',
        '    given-name: "X"',
        '  - name: "Teller"',
        '  - name: "Smith, Jones"',
      ].join("\n"),
    );
  });
});

// ── Round trip ────────────────────────────────────────────────────────

/** The CSL types Hayagriva tells apart. */
const TYPES = [
  "article",
  "article-journal",
  "article-newspaper",
  "book",
  "broadcast",
  "chapter",
  "collection",
  "document",
  "entry",
  "entry-encyclopedia",
  "event",
  "figure",
  "graphic",
  "legal_case",
  "legislation",
  "manuscript",
  "motion_picture",
  "musical_score",
  "paper-conference",
  "patent",
  "performance",
  "periodical",
  "post",
  "post-weblog",
  "report",
  "software",
  "song",
  "speech",
  "thesis",
  "webpage",
] as const;

const pieces = Schema.Literals([
  "a",
  "Bc",
  " ",
  "{",
  "}",
  "\\",
  "$",
  ": ",
  "#",
  '"',
  "'",
  "- ",
  ",",
  "~",
  "é",
  "<",
  "1",
]);
const text = Arbitrary.array(Arbitrary.schema(pieces), { maxLength: 6 }).pipe(
  Arbitrary.map((parts) => `x${parts.join("")}y`),
);
const flag = Arbitrary.schema(Schema.Boolean);
const maybe = (key: string, value: Arbitrary.Arbitrary<Schema.Json>) =>
  Arbitrary.all([flag, value]).pipe(
    Arbitrary.map(([present, json]) => (present ? [[key, json] as const] : [])),
  );
const name = Arbitrary.all([text, text, flag, flag]).pipe(
  Arbitrary.map(([family, given, hasGiven, hasPrefix]): Schema.Json =>
    Record.fromEntries([
      ["family", family] as const,
      ...(hasGiven ? [["given", given] as const] : []),
      ...(hasPrefix ? [["non-dropping-particle", "von"] as const] : []),
    ]),
  ),
);
const names = Arbitrary.array(name, { minLength: 1, maxLength: 3 });
const date = Arbitrary.all([
  Arbitrary.schema(Schema.Literals([-45, -1, 1, 800, 2020])),
  Arbitrary.schema(Schema.Literals([0, 1, 12])),
  flag,
]).pipe(
  Arbitrary.map(([year, month, isCirca]): Schema.Json => {
    const parts = {
      "date-parts": [month === 0 ? [year] : [year, month, 3]],
    };
    return isCirca ? { ...parts, circa: true } : parts;
  }),
);

/** Records of the variables the format models. */
const records = Arbitrary.all([
  Arbitrary.schema(Schema.Literals(TYPES)),
  text,
  Arbitrary.all([
    maybe("title-short", text),
    maybe("container-title", text),
    maybe("collection-title", text),
    maybe("collection-number", text),
    maybe("volume", text),
    maybe("issue", text),
    maybe("page", text),
    maybe("edition", text),
    maybe("publisher", text),
    maybe("genre", text),
    maybe("note", text),
    maybe("number", text),
    maybe("event-title", text),
    maybe("source", text),
    maybe("original-title", text),
    maybe("author", names),
    maybe("editor", names),
    maybe("translator", names),
    maybe("container-author", names),
    maybe("issued", date),
    maybe("original-date", date),
    maybe("DOI", Arbitrary.schema(Schema.Literals(["10.1000/x_y"]))),
    maybe("ISBN", Arbitrary.schema(Schema.Literals(["9780062316097"]))),
    maybe("ISSN", Arbitrary.schema(Schema.Literals(["2412-3129"]))),
  ]),
]).pipe(
  Arbitrary.map(([type, title, optional]) =>
    fromCslJson(
      Record.fromEntries([
        ["id", "key"] as const,
        ["citation-key", "key"],
        ["type", type],
        ["title", title],
        // An article whose only parent is an event reads as a talk.
        ...optional.flat().filter(([key]) => type !== "article" || key !== "event-title"),
      ]),
    ),
  ),
);

describe("round trip", () => {
  it.prop(
    "keeps the type, titles, names, dates, container, identifiers and key",
    [records],
    ([record]) => Equal.equals(toCslJson(read(toHayagriva([record]))), toCslJson(record)),
    { arbitrary: { runs: 300, seed: 247001 } },
  );
});
