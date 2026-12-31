/**
 * Unit tests for citation-key patterns: the default golden behaviour, every
 * supported marker and modifier, typed parse failures, and key safety.
 *
 * @module tests/unit/biblio-keys
 */

import * as Array from "effect/Array";
import * as Result from "effect/Result";
import { assert, describe, expect, it } from "vite-plus/test";
import { type BiblioRecord, fromCslJson, toCslJson } from "@thomasfosterau/effect-bib/Record";
import { CitationKeyPattern, citationKeys, toBibtex } from "@thomasfosterau/effect-bib/Write";

const compile = (source: string): CitationKeyPattern => {
  const parsed = CitationKeyPattern.parse(source);
  if (Result.isFailure(parsed)) assert.fail(parsed.failure.message);
  return parsed.success;
};

const record = fromCslJson({
  type: "article-journal",
  title: "The Origin of Species and Beyond Together",
  author: [
    { family: "Doe", given: "Jane" },
    { family: "Smith", given: "John" },
    { family: "Roe", given: "Richard" },
  ],
  issued: { "date-parts": [[2020, 3, 2]] },
  page: "7,41,73--97",
  "container-title": "Journal of Fish Biology",
  volume: "42",
  issue: "3",
  DOI: "10.1000/xyz123",
});

const generated = (source: string, input: BiblioRecord = record): string => {
  const keys = citationKeys([input], { pattern: compile(source), regenerate: true });
  expect(keys).toHaveLength(1);
  return keys[0] ?? "";
};

const keyed = (key: string) => fromCslJson({ type: "book", title: "T", "citation-key": key });

describe("default citation keys", () => {
  it("preserves the existing golden keys and collision suffixes", () => {
    const anonymous = fromCslJson({
      type: "book",
      title: "The Origin of Species",
      author: [{ family: "Darwin", given: "Charles" }],
      issued: { "date-parts": [[1859]] },
    });
    const records = [anonymous, anonymous, keyed("a b,c"), keyed("ab,c"), fromCslJson({})];
    const expected = ["darwin1859origin", "darwin1859origina", "abc", "abca", "ref"];
    expect(citationKeys(records)).toEqual(expected);
    expect(citationKeys(records, { pattern: CitationKeyPattern.default })).toEqual(expected);
    expect(citationKeys(records, { regenerate: false })).toEqual(expected);
  });
});

describe("citation-key markers", () => {
  it.each([
    ["[auth]", "Doe"],
    ["[authors]", "DoeSmithRoe"],
    ["[authEtAl]", "DoeEtAl"],
    ["[authors2]", "DoeSmithEtAl"],
    ["[authors3]", "DoeSmithRoe"],
    ["[authors4]", "DoeSmithRoe"],
    ["[title]", "OriginSpeciesBeyondTogether"],
    ["[shorttitle]", "OriginSpeciesBeyond"],
    ["[veryshorttitle]", "Origin"],
    ["[firstpage]", "7"],
    ["[YEAR]", "2020"],
    ["[MONTH]", "March"],
    ["[DAY]", "2"],
    ["[volume]", "42"],
    ["[issue]", "3"],
    ["[doi]", "10.1000/xyz123"],
    ["[journal]", "JournalofFishBiology"],
    ["[AUTHOR]", "JaneDoeandJohnSmithandRichardRoe"],
  ])("expands %s", (source, expected) => {
    expect(generated(source)).toBe(expected);
  });

  it("uses the second author for exactly two authors and editors as a fallback", () => {
    const two = fromCslJson({
      type: "book",
      title: "T",
      author: [{ family: "Doe" }, { family: "Smith" }],
    });
    expect(generated("[authEtAl]", two)).toBe("DoeSmith");
    const edited = fromCslJson({ type: "book", title: "T", editor: [{ family: "Editor" }] });
    expect(generated("[auth]", edited)).toBe("Editor");
  });

  it("expands literal text and generic fields before cleaning the key", () => {
    expect(generated("prefix-[YEAR]-[pages]")).toBe("prefix-2020-74173--97");
    expect(generated("[TITLE]")).toBe("TheOriginofSpeciesandBeyondTogether");
  });
});

describe("generic citation-key fields", () => {
  it("expands every supported entry field", () => {
    const input = fromCslJson({
      type: "book",
      title: "<i>Title</i>",
      "title-short": "Short",
      abstract: "Abstract",
      annote: "Annote",
      "publisher-place": "Place",
      author: [{ family: "Doe", given: "Jane" }],
      editor: [{ family: "Editor", given: "E" }],
      "container-title": "Container",
      issued: { "date-parts": [[2020, 3, 2]] },
      edition: "2",
      page: "7-9",
      issue: "3",
      keyword: "one, two",
      language: "en",
      note: "Note",
      publisher: "Publisher",
      "collection-title": "Series",
      version: "1",
      volume: "4",
      URL: "https://example.org",
      ISBN: "9780062316097",
      ISSN: "0028-0836",
      DOI: "10.1000/xyz123",
      PMID: "12345678",
      PMCID: "PMC1234567",
      number: "arXiv:1706.03762",
    });
    const cases = [
      ["[abstract]", "Abstract"],
      ["[address]", "Place"],
      ["[annote]", "Annote"],
      ["[arxiv]", "1706.03762"],
      ["[author]", "JaneDoe"],
      ["[booktitle]", "Container"],
      ["[date]", "2020-3-2"],
      ["[day]", "2"],
      ["[doi]", "10.1000/xyz123"],
      ["[edition]", "2"],
      ["[editor]", "EEditor"],
      ["[entrytype]", "book"],
      ["[firstpage]", "7"],
      ["[isbn]", "9780062316097"],
      ["[issn]", "0028-0836"],
      ["[issue]", "3"],
      ["[journal]", "Container"],
      ["[journaltitle]", "Container"],
      ["[keyword]", "onetwo"],
      ["[keywords]", "onetwo"],
      ["[language]", "en"],
      ["[langid]", "en"],
      ["[location]", "Place"],
      ["[month]", "March"],
      ["[note]", "Note"],
      ["[number]", "3"],
      ["[page]", "7-9"],
      ["[pages]", "7-9"],
      ["[pmcid]", "PMC1234567"],
      ["[pmid]", "12345678"],
      ["[publisher]", "Publisher"],
      ["[series]", "Series"],
      ["[SHORTTITLE]", "Short"],
      ["[TITLE]", "Title"],
      ["[type]", "book"],
      ["[url]", "https://example.org"],
      ["[version]", "1"],
      ["[volume]", "4"],
      ["[year]", "2020"],
    ] as const;
    Array.forEach(cases, ([marker, expected]) => {
      expect(generated(marker, input), marker).toBe(expected);
    });
    const report = fromCslJson({ type: "report", title: "T", number: "R7" });
    expect(generated("[number]", report)).toBe("R7");
  });

  it("uses ref for author markers when a record has no contributors", () => {
    const empty = fromCslJson({});
    expect(generated("[auth]", empty)).toBe("ref");
    expect(generated("[authEtAl]", empty)).toBe("ref");
    expect(generated("[authors2]", empty)).toBe("ref");
    expect(generated("[author]", empty)).toBe("ref");
    expect(generated("[editor]", empty)).toBe("ref");
    expect(generated("[year]", empty)).toBe("ref");
  });
});

describe("citation-key modifiers", () => {
  it.each([
    ["[auth:lower]", "doe"],
    ["[auth:upper]", "DOE"],
    ["[authors:abbr]", "DSR"],
    ["[journal:abbr]", "JoFB"],
    ["[TITLE:truncate3]", "The"],
    ["[auth:upper:lower]", "doe"],
    ["[auth:lower:upper]", "DOE"],
    ["[auth:truncate2:upper]", "DO"],
    ["[auth:lower]_[shorttitle]_[YEAR]", "doe_OriginSpeciesBeyond_2020"],
  ])("applies %s from left to right", (source, expected) => {
    expect(generated(source)).toBe(expected);
  });
});

describe("citation-key options", () => {
  it("keeps own keys by default and regenerates them on request", () => {
    const input = fromCslJson({ ...toCslJson(record), "citation-key": "my key" });
    const pattern = compile("[auth][YEAR]");
    expect(citationKeys([input], { pattern })).toEqual(["mykey"]);
    expect(citationKeys([input], { pattern, regenerate: true })).toEqual(["Doe2020"]);
  });

  it("suffixes collisions after applying a custom pattern", () => {
    expect(
      citationKeys([record, record], { pattern: compile("[auth][YEAR]"), regenerate: true }),
    ).toEqual(["Doe2020", "Doe2020a"]);
  });

  it("threads patterns through the BibTeX writer", () => {
    const written = toBibtex([record], {
      pattern: compile("[auth][YEAR]"),
      regenerate: true,
    });
    expect(written.split("\n")[0]).toBe("@article{Doe2020,");
  });

  it("uses ref when a pattern expands to nothing and removes every unsafe character", () => {
    expect(generated(" ,{()}\"#%'=\\~", fromCslJson({}))).toBe("ref");
    const key = generated(" [auth] ,{()}\"#%'=\\~");
    expect(key).toBe("Doe");
    expect(key).not.toMatch(/[\s,{}()"#%'=\\~]/);
  });
});

describe("invalid citation-key patterns", () => {
  it("reports an unsupported marker at its position", () => {
    const parsed = CitationKeyPattern.parse("pre[unknown]post");
    if (Result.isSuccess(parsed)) assert.fail("expected an unsupported marker");
    expect(parsed.failure).toMatchObject({ offset: 3, marker: "unknown" });
  });

  it("reports an unsupported modifier at its position", () => {
    const parsed = CitationKeyPattern.parse("[auth:regex]");
    if (Result.isSuccess(parsed)) assert.fail("expected an unsupported modifier");
    expect(parsed.failure).toMatchObject({ offset: 6, marker: "regex" });
  });

  it.each([
    "",
    "[auth",
    "[]",
    "[authors0]",
    "[authors1000001]",
    "[authors999999999999999999999]",
    "[auth:truncate-1]",
    "[auth:truncate1000001]",
  ])("rejects %j without throwing", (source) => {
    expect(Result.isFailure(CitationKeyPattern.parse(source))).toBe(true);
  });

  it("bounds pattern length and part count", () => {
    expect(Result.isFailure(CitationKeyPattern.parse("x".repeat(1025)))).toBe(true);
    expect(Result.isFailure(CitationKeyPattern.parse("[auth]".repeat(129)))).toBe(true);
  });

  it("parsing and generation are total and safe for arbitrary patterns", () => {
    let state = 248;
    const random = () => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 0x100000000;
    };
    const alphabet = ["[", "]", ":", "a", "0", " ", "\n", "\\", "{", "é"];
    const sources = Array.makeBy(100, () =>
      Array.makeBy(20, () => alphabet[Math.floor(random() * alphabet.length)]).join(""),
    );
    Array.forEach(sources, (source) => {
      const parsed = CitationKeyPattern.parse(source);
      if (Result.isFailure(parsed)) return;
      expect(
        citationKeys([record], { pattern: parsed.success, regenerate: true }).every(
          (key) => !/[\s,{}()"#%'=\\~]/.test(key),
        ),
      ).toBe(true);
    });
  });
});
