import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import {
  CiteMode,
  CitePosition,
  HighlightSkipReason,
  ImportFormat,
  LatexDialect,
  LocatorLabel,
  ParseMode,
  ReferenceClass,
  SkipReason,
} from "@thomasfosterau/effect-bib";
import { XmlImportFormat } from "@thomasfosterau/effect-bib/xml";

const expectLiterals = <const A extends readonly [string, ...string[]]>(
  schema: Schema.Literals<A>,
  expected: A,
): void => {
  const invalid: unknown = "not-a-member";
  expect(schema.literals).toEqual(expected);
  expect(Schema.decodeOption(schema)(expected[0])).toEqual(Option.some(expected[0]));
  expect(Schema.decodeUnknownOption(schema)(invalid)).toEqual(Option.none());
};

describe("closed-union runtime schemas", () => {
  it("lists and decodes parser and highlight members", () => {
    expect.hasAssertions();
    expectLiterals(SkipReason, [
      "no-identifier",
      "no-title",
      "malformed",
      "too-large",
      "truncated",
    ]);
    expectLiterals(ParseMode, ["import", "lenient"]);
    expectLiterals(ImportFormat, [
      "bibtex",
      "zotero-json",
      "csl-yaml",
      "csv",
      "ris",
      "medline",
      "refer",
    ]);
    expectLiterals(HighlightSkipReason, [
      "bookmark",
      "no-text",
      "malformed",
      "too-large",
      "truncated",
    ]);
  });

  it("lists and decodes render and writer members", () => {
    expect.hasAssertions();
    expectLiterals(CiteMode, ["normal", "suppress-author", "author-only", "author-in-text"]);
    expectLiterals(CitePosition, ["first", "subsequent", "ibid", "ibid-with-locator"]);
    expectLiterals(LocatorLabel, [
      "act",
      "appendix",
      "article-locator",
      "book",
      "canon",
      "chapter",
      "column",
      "elocation",
      "equation",
      "figure",
      "folio",
      "issue",
      "line",
      "note",
      "opus",
      "page",
      "paragraph",
      "part",
      "rule",
      "scene",
      "section",
      "sub-verbo",
      "supplement",
      "table",
      "timestamp",
      "title-locator",
      "verse",
      "version",
      "volume",
    ]);
    expectLiterals(ReferenceClass, ["book", "chapter", "article", "webpage", "generic"]);
    expectLiterals(LatexDialect, ["bibtex", "biblatex"]);
  });

  it("lists and decodes XML members", () => {
    expect.hasAssertions();
    expectLiterals(XmlImportFormat, ["endnote-xml", "mods"]);
  });
});
