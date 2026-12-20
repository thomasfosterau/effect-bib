/**
 * File-format parsers for bibliographic import — **BibTeX**, **CSL-JSON**
 * (the Zotero export shape), **CSL YAML**, reading-list **CSV**, **RIS**,
 * **MEDLINE** and **Refer** — each emitting the CSL-aligned
 * {@link BiblioRecord}. Each reader lives in its own module under
 * `src/read/`, with the shared types and record assembly in
 * `src/read/shared.ts` and the tagged-line machinery in
 * `src/read/tagged.ts`; this module re-exports the readers and holds the
 * {@link parseBibliographicFile} dispatch, so the public API is unchanged
 * by the split.
 *
 * The parsers are the file-side analogue of the source-client normalisers:
 * where the lookup path resolves a single identifier against an upstream
 * API, this path lifts a whole exported library off disk. Every parser is
 * built on `effect` alone, except the BibTeX scanner, a grammar in
 * `@thomasfosterau/effect-parse` combinators, and they share these properties:
 *
 * - **pure, no network, no DB** — every function is unit-testable without
 *   a database or a fetch.
 * - **lenient, per-record, fail-soft** — a malformed entry is *skipped*
 *   with a typed reason, never throwing and never failing the whole batch.
 *   Each parser returns one {@link ParseOutcome} per source entry.
 * - **field-by-field validation** — titles / names run through
 *   `sanitiseText`, years through `sanitiseYear`, and identifiers through
 *   the checksum-validating decoders ({@link decodeIsbn},
 *   {@link decodeDoi}), which are the SSRF / path-injection guards, before
 *   anything is trusted. An ISBN must pass its checksum to parse.
 * - **full-fidelity BibTeX** — macros, LaTeX decoding, BibTeX name rules,
 *   `crossref` / `xdata` inheritance and the BibLaTeX field set (see
 *   {@link parseBibtex}); a field with no typed slot is kept in `extra`.
 * - **resource bounds** — total input length ({@link MAX_INPUT_LENGTH}),
 *   per-field length (`MAX_TEXT_FIELD_LENGTH`), author count
 *   (`MAX_AUTHORS`), and record count ({@link MAX_RECORDS}) are all capped,
 *   each by default; {@link ParseOptions} sets them per call. Input over the
 *   cap is one `too-large` outcome, and entries past the record cap one
 *   trailing `truncated` outcome, never a silent empty result.
 * - **source positions** — a BibTeX, RIS or CSV outcome carries the
 *   {@link SourcePosition} of its entry, for a toolchain to report.
 *
 * Two modes. **`import`** (the default) is the library-import policy: a
 * record needs a title **and** at least one dedup identifier (ISBN or DOI)
 * to parse; otherwise it is skipped (`no-title` / `no-identifier`), so file
 * imports share a dedup namespace with identifier lookups. **`lenient`**
 * reads every entry the format admits, as a document's bibliography needs:
 * no title or identifier is required, and CSL-JSON items are read with
 * {@link fromCslJson} in full. Either way an entry's key (BibTeX's citation
 * key, RIS `ID`, CSL-JSON `id` / `citation-key`) is the record's `id` and
 * `citation-key`. `provenance.source` records which format the record
 * arrived through.
 *
 * @copyright Thomas Foster
 * @module effect-bib/parse
 * @since 0.1.0
 */

import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import { parseBibtex } from "./read/bibtex.ts";
import { parseZoteroJson } from "./read/csl-json.ts";
import { parseCslYaml } from "./read/csl-yaml.ts";
import { parseCsv } from "./read/csv.ts";
import { parseMedline } from "./read/medline.ts";
import { parseRefer } from "./read/refer.ts";
import { parseRis } from "./read/ris.ts";
import type { ParseOptions, ParseOutcome } from "./read/shared.ts";

/**
 * The shared outcome types, options, bounds, positions and record assembly.
 *
 * @since 0.1.0
 */
export * from "./read/shared.ts";
/**
 * The BibTeX / BibLaTeX reader.
 *
 * @since 0.1.0
 */
export * from "./read/bibtex.ts";
/**
 * The Zotero / CSL-JSON reader.
 *
 * @since 0.1.0
 */
export * from "./read/csl-json.ts";
/**
 * The CSL YAML reader.
 *
 * @since 0.1.0
 */
export * from "./read/csl-yaml.ts";
/**
 * The reading-list CSV reader.
 *
 * @since 0.1.0
 */
export * from "./read/csv.ts";
/**
 * The RIS reader.
 *
 * @since 0.1.0
 */
export * from "./read/ris.ts";
/**
 * The PubMed / MEDLINE reader.
 *
 * @since 0.1.0
 */
export * from "./read/medline.ts";
/**
 * The Refer / EndNote tagged reader.
 *
 * @since 0.1.0
 */
export * from "./read/refer.ts";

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
 * row; CSL-JSON has none).
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import { parseBibliographicFile } from "@thomasfosterau/effect-bib"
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
