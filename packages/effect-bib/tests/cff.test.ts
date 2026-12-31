/**
 * Unit and round-trip tests for the CFF 1.2.0 reader/writer: schema-guide
 * examples, full YAML, mapping precedence, bounds, and hostile input.
 *
 * @module tests/unit/biblio-cff
 */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import { assert, describe, expect, it } from "vite-plus/test";
import { type ParseOutcome } from "@thomasfosterau/effect-bib/Parse";
import { type BiblioRecord, fromCslJson } from "@thomasfosterau/effect-bib/Record";
import {
  detectYamlFormat,
  parseBibliographicYaml,
  parseCff,
  toCff,
} from "@thomasfosterau/effect-bib/Yaml";
import { expectAt, skipped } from "./assert.ts";

/** The records of parsed outcomes, failing the test on a skipped one. */
function records(outcomes: readonly ParseOutcome[]): BiblioRecord[] {
  return outcomes.map((outcome) => {
    if (outcome.outcome !== "parsed") assert.fail(`skipped: ${outcome.reason}`);
    return outcome.record;
  });
}

const minimal = [
  "authors:",
  "  - family-names: Druskat",
  "    given-names: Stephan",
  "cff-version: 1.2.0",
  'message: "If you use this software, please cite it using these metadata."',
  'title: "My Research Software"',
].join("\n");

const withReferences = [
  "authors:",
  "  - family-names: Druskat",
  "    given-names: Stephan",
  "cff-version: 1.2.0",
  "message: Cite the software and its paper",
  "preferred-citation:",
  "  authors:",
  "    - family-names: Druskat",
  "      given-names: Stephan",
  "  title: Software paper about My Research Software",
  "  type: article",
  "  doi: 10.5281/zenodo.123456",
  "  year: 2021",
  "references:",
  "  - authors:",
  "      - family-names: Spaaks",
  "        given-names: Jurriaan H.",
  "    title: The foundation of Research Software",
  "    type: software",
  "  - authors:",
  "      - family-names: Haines",
  "        given-names: Robert",
  "    title: Ruby CFF Library",
  "    type: software",
  "    version: 1.0",
  "title: My Research Software",
].join("\n");

describe("parseCff schema-guide examples", () => {
  it("reads the minimal example", () => {
    const [record] = records(parseCff(minimal, { mode: "lenient" }));
    expect(record).toMatchObject({
      type: "software",
      title: "My Research Software",
      author: [{ family: "Druskat", given: "Stephan" }],
      identifiers: {},
      provenance: { source: "cff" },
      extra: { "cff.message": "If you use this software, please cite it using these metadata." },
    });
  });

  it("reads the typical example, identifiers, licenses, and person/entity authors", () => {
    const source = [
      'abstract: "This is my awesome research software. It does many things."',
      "authors:",
      "  - family-names: Druskat",
      "    given-names: Stephan",
      "    name-particle: van",
      "    name-suffix: Jr.",
      "    orcid: https://orcid.org/0000-0002-1825-0097",
      "  - name: The Research Software Project",
      "cff-version: 1.2.0",
      'date-released: "2021-07-18"',
      "doi: 10.5281/zenodo.123456",
      "identifiers:",
      "  - type: doi",
      "    value: 10.5281/zenodo.123457",
      "  - type: url",
      "    value: https://example.org/software",
      "keywords:",
      '  - "awesome software"',
      "  - research",
      "license: [Apache-2.0, MIT]",
      "message: Cite this software",
      "repository-code: https://github.com/citation-file-format/my-research-software",
      "title: My Research Software",
      "version: 0.11.2",
    ].join("\n");
    const record = expectAt(records(parseCff(source, { mode: "lenient" })), 0, "a CFF record");
    expect(record).toMatchObject({
      type: "software",
      title: "My Research Software",
      version: "0.11.2",
      abstract: "This is my awesome research software. It does many things.",
      issued: { "date-parts": [[2021, 7, 18]] },
      keyword: "awesome software, research",
      license: "Apache-2.0 OR MIT",
      URL: "https://example.org/software",
      author: [
        {
          family: "Druskat",
          given: "Stephan",
          "non-dropping-particle": "van",
          suffix: "Jr.",
          orcid: "0000-0002-1825-0097",
        },
        { literal: "The Research Software Project" },
      ],
      extra: {
        "cff.message": "Cite this software",
        "cff.repository-code": "https://github.com/citation-file-format/my-research-software",
      },
    });
    expect(record.identifiers.doi).toBe("10.5281/zenodo.123456");
  });

  it("reads preferred-citation before references and marks only the preferred outcome", () => {
    const outcomes = parseCff(withReferences, { mode: "lenient" });
    expect(outcomes.map((outcome) => outcome.outcome)).toEqual([
      "parsed",
      "parsed",
      "parsed",
      "parsed",
    ]);
    expect(
      outcomes.map((outcome) => (outcome.outcome === "parsed" ? outcome.preferred : undefined)),
    ).toEqual([undefined, true, undefined, undefined]);
    const parsed = records(outcomes);
    expect(parsed.map((record) => record.type)).toEqual([
      "software",
      "article",
      "software",
      "software",
    ]);
    expect(parsed.map((record) => record.title)).toEqual([
      "My Research Software",
      "Software paper about My Research Software",
      "The foundation of Research Software",
      "Ruby CFF Library",
    ]);
    expect(parsed[1]?.issued).toEqual({ "date-parts": [[2021]] });
    expect(parsed[3]?.version).toBe("1");
  });

  it("reads common reference fields and full-YAML anchors and merge keys", () => {
    const source = [
      "cff-version: 1.2.0",
      "title: Root",
      "authors:",
      "  - &author",
      "    family-names: Druskat",
      "    given-names: Stephan",
      "references:",
      "  - title: A paper",
      "    type: article",
      "    authors:",
      "      - <<: *author",
      "    journal: Journal of Hard Science Fiction",
      "    volume: 42",
      "    issue: 13",
      "    pages: 1-20",
      "    year: 2099",
    ].join("\n");
    const [root, reference] = records(parseCff(source, { mode: "lenient" }));
    expect(root?.author).toEqual([{ family: "Druskat", given: "Stephan" }]);
    expect(reference).toMatchObject({
      type: "article",
      author: [{ family: "Druskat", given: "Stephan" }],
      "container-title": "Journal of Hard Science Fiction",
      volume: "42",
      issue: "13",
      page: "1-20",
      issued: { "date-parts": [[2099]] },
    });
  });
});

describe("CFF mapping precedence and bounds", () => {
  it("uses the first valid DOI and url before identifier-url and repository-code fallbacks", () => {
    const source = [
      "cff-version: 1.2.0",
      "title: T",
      "doi: not-a-doi",
      "identifiers:",
      "  - {type: doi, value: also-bad}",
      "  - {type: doi, value: '10.5281/ZENODO.123456'}",
      "  - {type: url, value: 'https://example.org/identifier'}",
      "repository-code: https://example.org/repository",
    ].join("\n");
    const record = expectAt(records(parseCff(source, { mode: "lenient" })), 0, "a CFF record");
    expect(record.identifiers.doi).toBe("10.5281/zenodo.123456");
    expect(record.URL).toBe("https://example.org/identifier");
    const withTopLevelUrl = records(
      parseCff(`${source}\nurl: https://example.org/top\n`, { mode: "lenient" }),
    )[0];
    expect(withTopLevelUrl?.URL).toBe("https://example.org/top");
    const repositoryOnly = records(
      parseCff("cff-version: 1.2.0\ntitle: T\nrepository-code: https://example.org/repo\n", {
        mode: "lenient",
      }),
    )[0];
    expect(repositoryOnly?.URL).toBe("https://example.org/repo");
  });

  it("applies the import policy and input/record/author/field caps", () => {
    expect(parseCff(minimal)).toEqual([skipped("no-identifier")]);
    expect(parseCff("cff-version: 1.2.0\ndoi: 10.5281/zenodo.123456\n")).toEqual([
      skipped("no-title"),
    ]);
    expect(parseCff(minimal, { maxInputLength: 10 })).toEqual([skipped("too-large")]);
    const capped = parseCff(withReferences, { mode: "lenient", maxRecords: 2 });
    expect(capped).toHaveLength(3);
    expect(capped[2]).toEqual(skipped("truncated"));
    const [limited] = records(
      parseCff(minimal, { mode: "lenient", maxFieldLength: 5, maxAuthors: 1 }),
    );
    expect(limited?.title).toBe("My Re");
    expect(limited?.author).toEqual([{ family: "Drusk", given: "Steph" }]);
  });

  it("keeps valid fields when other fields have hostile shapes", () => {
    const source = [
      "cff-version: 1.2.0",
      "title: [not, text]",
      "authors: not-a-list",
      "identifiers: not-a-list",
      "date-released: 2021-99-99",
      "keywords: {not: a-list}",
      "version: 1.2",
    ].join("\n");
    const record = expectAt(records(parseCff(source, { mode: "lenient" })), 0, "a CFF record");
    expect(record.title).toBeUndefined();
    expect(record.author).toBeUndefined();
    expect(record.issued).toBeUndefined();
    expect(record.identifiers).toEqual({});
    expect(record.version).toBe("1.2");
    const outcomes = parseCff(
      "cff-version: 1.2.0\ntitle: T\nreferences: not-a-list\npreferred-citation: nope\n",
      { mode: "lenient" },
    );
    expect(outcomes.map((outcome) => outcome.outcome)).toEqual(["parsed", "skipped", "skipped"]);
  });
});

describe("CFF detection and malformed input", () => {
  it("detects and dispatches CFF without claiming CSL YAML", () => {
    expect(detectYamlFormat(`---\n${minimal}`)).toEqual(Option.some("cff"));
    expect(detectYamlFormat(`﻿${minimal}`)).toEqual(Option.some("cff"));
    expect(detectYamlFormat("references: []\n")).toEqual(Option.none());
    expect(detectYamlFormat("  cff-version: 1.2.0\n")).toEqual(Option.none());
    expect(parseBibliographicYaml(minimal, "cff", { mode: "lenient" })[0]?.outcome).toBe("parsed");
  });

  it.each([
    "",
    "not: cff",
    "cff-version: 1.1.0\ntitle: T",
    "cff-version: 1.2.0\ntitle: [unclosed",
    "- cff-version\n- 1.2.0",
    "cff-version: 1.2.0\ntitle: 'unterminated",
  ])("rejects malformed or unsupported input %j", (source) => {
    expect(parseCff(source, { mode: "lenient" })).toEqual([skipped("malformed")]);
  });

  it("refuses a long digit run as malformed instead of decoding it in quadratic time", () => {
    const lenient = { mode: "lenient" } as const;
    expect(parseCff(`cff-version: 1.2.0\ntitle: ${"1".repeat(5000)}x`, lenient)).toEqual([
      skipped("malformed"),
    ]);
    // YAML's `_` digit separators normalize away before the number check.
    expect(parseCff(`cff-version: 1.2.0\ntitle: ${"1_".repeat(3000)}x`, lenient)).toEqual([
      skipped("malformed"),
    ]);
    // A quoted scalar is guarded too.
    expect(parseCff(`cff-version: 1.2.0\ntitle: "${"1".repeat(5000)}x"`, lenient)).toEqual([
      skipped("malformed"),
    ]);
  });

  it("parses a digit run up to the guard's bound", () => {
    const title = `${"1".repeat(256)}x`;
    const [outcome] = parseCff(`cff-version: 1.2.0\ntitle: ${title}`, { mode: "lenient" });
    expect(outcome?.outcome).toBe("parsed");
    expect(outcome?.outcome === "parsed" ? outcome.record.title : undefined).toBe(title);
    expect(parseCff(`cff-version: 1.2.0\ntitle: ${"1".repeat(257)}x`, { mode: "lenient" })).toEqual(
      [skipped("malformed")],
    );
  });

  it("is total and bounded for deterministic arbitrary strings and deep nesting", () => {
    let state = 246;
    const random = () => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 0x100000000;
    };
    const alphabet = [
      "cff-version:",
      "authors:",
      "[",
      "]",
      "{",
      "}",
      ":",
      "#",
      "&",
      "*",
      "\n",
      " ",
      "é",
    ];
    const sources = Array.makeBy(100, () =>
      Array.makeBy(20, () => alphabet[Math.floor(random() * alphabet.length)]).join(""),
    );
    const deep = `cff-version: 1.2.0\n${Array.makeBy(100, (index) => `${"  ".repeat(index)}k: v`).join("\n")}`;
    Array.forEach(sources, (source) => {
      const outcomes = parseCff(source, {
        mode: "lenient",
        maxInputLength: 1024,
        maxRecords: 8,
      });
      expect(outcomes.length).toBeLessThanOrEqual(9);
    });
    expect(
      parseCff(deep, { mode: "lenient", maxInputLength: 20_000, maxRecords: 8 }).length,
    ).toBeLessThanOrEqual(9);
  });
});

describe("toCff round trips and edge cases", () => {
  const record = fromCslJson({
    type: "software",
    title: 'My "Research": Software [1.2]',
    author: [
      {
        family: "Druskat",
        given: "Stephan",
        "non-dropping-particle": "van",
        suffix: "Jr.",
        orcid: "https://orcid.org/0000-0002-1825-0097",
      },
      { literal: 'The "Research" Project' },
    ],
    version: "0.11.2",
    issued: { "date-parts": [[2021, 7, 18]] },
    DOI: "10.5281/zenodo.123456",
    URL: "https://example.org/landing?a=1&b=2",
    license: "Apache-2.0 OR MIT",
    abstract: 'Line one\nLine two: "quoted"',
    keyword: "awesome software, research",
    "cff.repository-code": "https://github.com/example/project",
    "cff.message": "Custom citation instruction",
  });

  it("round-trips every mapped field, including special YAML text and extra metadata", () => {
    const written = toCff(record);
    expect(written).toContain('cff-version: "1.2.0"');
    expect(written).toContain('message: "Custom citation instruction"');
    expect(written).toContain('repository-code: "https://github.com/example/project"');
    const [back] = records(parseCff(written, { mode: "lenient" }));
    expect(back).toMatchObject({
      type: "software",
      title: record.title,
      author: record.author,
      version: record.version,
      issued: record.issued,
      URL: record.URL,
      license: record.license,
      abstract: record.abstract,
      keyword: record.keyword,
      extra: record.extra,
    });
    expect(back?.identifiers.doi).toBe(record.identifiers.doi);
  });

  it("honours a message override and writes datasets", () => {
    const dataset = fromCslJson({
      type: "dataset",
      title: "Data",
      author: [{ literal: "Project" }],
    });
    const written = toCff(dataset, { message: "Cite this dataset" });
    expect(written).toContain('type: "dataset"');
    expect(written).toContain('message: "Cite this dataset"');
    expect(records(parseCff(written, { mode: "lenient" }))[0]?.type).toBe("dataset");
  });

  it("refuses records without the required title or a usable author", () => {
    expect(toCff(fromCslJson({ type: "software", author: [{ family: "Doe" }] }))).toBe("");
    expect(toCff(fromCslJson({ type: "software", title: "T" }))).toBe("");
    expect(toCff(fromCslJson({ type: "software", title: "T", author: [{}] }))).toBe("");
  });

  it("drops dates CFF cannot represent and strips CSL markup", () => {
    const literal = fromCslJson({
      type: "software",
      title: "T",
      author: [{ family: "Doe" }],
      issued: { literal: "forthcoming" },
    });
    expect(toCff(literal)).not.toContain("date-released");
    Array.forEach([[[2021]], [[2021, 7]]], (parts) => {
      const partial = fromCslJson({
        type: "software",
        title: "T",
        author: [{ family: "Doe" }],
        issued: { "date-parts": parts },
      });
      expect(toCff(partial)).not.toContain("date-released");
    });
    const markup = fromCslJson({
      type: "software",
      title: "My <i>Research</i> Software",
      author: [{ family: "Doe" }],
    });
    expect(records(parseCff(toCff(markup), { mode: "lenient" }))[0]?.title).toBe(
      "My Research Software",
    );
  });

  it("round-trips YAML-significant scalars", () => {
    const values = ['"', "'", "\\", ": ", "#", "---", "null", "true", "1.2.0", "😀", "[x]", "{x}"];
    Array.forEach(values, (value) => {
      const input = fromCslJson({
        type: "software",
        title: value,
        author: [{ literal: value }],
        version: value,
        abstract: value,
      });
      const [back] = records(parseCff(toCff(input), { mode: "lenient" }));
      expect(back?.title).toBe(input.title);
      expect(back?.author).toEqual(input.author);
      expect(back?.version).toBe(input.version);
      expect(back?.abstract).toBe(input.abstract);
    });
  });
});
