/**
 * Reading a file by its format's name, and guessing that name from the
 * content.
 *
 * @copyright Thomas Foster
 * @module effect-bib/read/file
 * @since 0.1.0
 */

import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { parseBibtex } from "./bibtex.ts";
import { parseZoteroJson } from "./csl-json.ts";
import { parseCslYaml } from "./csl-yaml.ts";
import { parseCsv } from "./csv.ts";
import { parseMedline } from "./medline.ts";
import { parseRefer } from "./refer.ts";
import { parseRis } from "./ris.ts";
import type { ParseOptions, ParseOutcome } from "./shared.ts";

/**
 * The runtime schema for {@link ImportFormat}.
 *
 * @since 0.4.0
 */
export const ImportFormat = Schema.Literals([
  "bibtex",
  "zotero-json",
  "csl-yaml",
  "csv",
  "ris",
  "medline",
  "refer",
]);

/**
 * The file formats this module can parse.
 *
 * @since 0.1.0
 */
export type ImportFormat = typeof ImportFormat.Type;

/**
 * Parses raw file `content` of the given `format` into a list of
 * per-entry {@link ParseOutcome}s. Pure: no network, no database. `format`
 * is an {@link ImportFormat} (`"bibtex" | "zotero-json" | "csl-yaml" |
 * "csv" | "ris" | "medline" | "refer"`); each format's own parser is exported
 * too, and `detectFormat` guesses a format from the content. Over the
 * input-length cap (`maxInputLength`, default {@link MAX_INPUT_LENGTH}) the
 * input yields one `too-large` outcome; otherwise every recognised entry
 * yields exactly one outcome, up to the record cap (`maxRecords`, default
 * {@link MAX_RECORDS}), then one `truncated` outcome if more entries
 * followed; an entry (or a whole JSON or CSV file) that could not be read is
 * `malformed`. `options` sets the {@link ParseMode} and the bounds. In
 * `import` mode (the default) a record needs a title and an ISBN or DOI, else
 * it is skipped (`no-title` / `no-identifier`); in `lenient` mode every entry
 * the format admits is a record, as a document's bibliography needs. CSL-JSON
 * and CSL YAML items are read in full with `fromCslJson` in either mode (an
 * item with no `type` takes one from its identifier in `import` mode). An
 * entry's key (BibTeX's citation key, RIS `ID`, a CSV `key` / `citation key`
 * / `id` column, CSL-JSON `id` / `citation-key`) is the record's `id` and
 * `citation-key`. Each outcome's `position` is the entry's
 * {@link SourcePosition} (`offset`, `line`, `column` of a BibTeX entry's `@`,
 * an RIS `TY` line, the first line of a MEDLINE or Refer record, or a CSV
 * row; `Option.none()` for CSL-JSON).
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import { parseBibliographicFile } from "@thomasfosterau/effect-bib/Parse"
 *
 * // (Each entry on one line here only because a line-leading `@` would read
 * // as a JSDoc tag; a real file has the usual layout.)
 * const bibtex = [
 *   "@book{harari2015, title = {Sapiens: A Brief History of Humankind},",
 *   "  author = {Harari, Yuval Noah}, publisher = {Harper}, year = {2015},",
 *   "  isbn = {9780062316097}}",
 *   "@article{untitled, author = {Nobody}, year = {2020}}",
 * ].join("\n")
 *
 * const outcomes = parseBibliographicFile(bibtex, "bibtex")
 *
 * // One outcome per entry: the book parsed, the titleless article was
 * // skipped with a reason rather than failing the batch.
 * assert.deepStrictEqual(outcomes.map((outcome) => outcome.outcome), ["parsed", "skipped"])
 * assert.strictEqual(outcomes[0].outcome === "parsed" ? outcomes[0].record.identifiers.isbn : undefined, "9780062316097")
 * assert.strictEqual(outcomes[1].outcome === "skipped" ? outcomes[1].reason : undefined, "no-title")
 * ```
 *
 * @since 0.1.0
 */
export function parseBibliographicFile(
  content: string,
  format: ImportFormat,
  options: ParseOptions = {},
): ParseOutcome[] {
  return Match.value(format).pipe(
    Match.when("bibtex", () => parseBibtex(content, options)),
    Match.when("zotero-json", () => parseZoteroJson(content, options)),
    Match.when("csl-yaml", () => parseCslYaml(content, options)),
    Match.when("csv", () => parseCsv(content, options)),
    Match.when("ris", () => parseRis(content, options)),
    Match.when("medline", () => parseMedline(content, options)),
    Match.when("refer", () => parseRefer(content, options)),
    Match.exhaustive,
  );
}

/** How much of the input the sniffing reads: the formats show themselves in their first entries. */
const SNIFF_LENGTH = 64_000;

/** True when the text is JSON. */
const isJson = (text: string): boolean =>
  Option.isSome(Schema.decodeOption(Schema.fromJsonString(Schema.Unknown))(text));

/** A CSV header naming a title column (the column the CSV parser requires). */
const CSV_TITLE_HEADER = /^(?:[^\n,]*,)*\s*"?(?:title|name)"?\s*(?:,|$)/i;

/**
 * Guesses the {@link ImportFormat} of a bibliographic file from its
 * content: CSL-JSON (`zotero-json`) when it is a JSON array or object, RIS
 * when a line is a `TY  - ` tag, MEDLINE (`medline`) when a line is a
 * `PMID- ` tag, CSL YAML when it holds a `references:` key (a bibliography
 * file or Markdown front matter), BibTeX when a line opens an `@type{`
 * entry, Refer (`refer`) when at least two lines are `%X value` tags, and
 * CSV when its first line is a header with a `title` column. `Option.none()` when it is none of them. Reads at most the first
 * 64 000 characters (all of a JSON document); pure and total.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import * as Option from "effect/Option"
 * import { detectFormat } from "@thomasfosterau/effect-bib/Parse"
 *
 * assert.deepStrictEqual(detectFormat("% my library\n@article{key, title = {T}}"), Option.some("bibtex"))
 * assert.deepStrictEqual(detectFormat("TY  - JOUR\nTI  - T\nER  - "), Option.some("ris"))
 * assert.deepStrictEqual(detectFormat("PMID- 31452104\nTI  - T"), Option.some("medline"))
 * assert.deepStrictEqual(detectFormat("%0 Book\n%T Sapiens"), Option.some("refer"))
 * assert.deepStrictEqual(detectFormat('[{"type": "book", "title": "T"}]'), Option.some("zotero-json"))
 * assert.deepStrictEqual(detectFormat("---\nreferences:\n- id: a\n"), Option.some("csl-yaml"))
 * assert.deepStrictEqual(detectFormat("Title,Author\nSapiens,Harari"), Option.some("csv"))
 * assert.deepStrictEqual(detectFormat("just some notes"), Option.none())
 * ```
 *
 * @since 0.1.0
 */
export function detectFormat(content: string): Option.Option<ImportFormat> {
  const text = content.replace(/^﻿/, "").trimStart();
  const head = text.slice(0, SNIFF_LENGTH);
  if ((text.startsWith("[") || text.startsWith("{")) && isJson(text))
    return Option.some("zotero-json");
  if (/^TY {2}- /m.test(head)) return Option.some("ris");
  if (/^PMID- ?\d/m.test(head)) return Option.some("medline");
  if (/^references\s*:/m.test(head)) return Option.some("csl-yaml");
  if (/^\s*@\s*[A-Za-z]+\s*[{(]/m.test(head)) return Option.some("bibtex");
  if ((head.match(/^%[0-9A-Z@] \S/gm) ?? []).length >= 2) return Option.some("refer");
  if (CSV_TITLE_HEADER.test(head.split(/\r?\n/, 1)[0] ?? "")) return Option.some("csv");
  return Option.none();
}
