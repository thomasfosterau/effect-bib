/**
 * File-format parsers for bibliographic import — **BibTeX**, **CSL-JSON**
 * (the Zotero export shape), **CSL YAML**, reading-list **CSV**, **RIS**,
 * **MEDLINE** and **Refer** — each emitting the CSL-aligned
 * {@link BiblioRecord}. Each reader lives in its own module under
 * `src/read/`, with the shared types and record assembly in
 * `src/read/shared.ts` and the tagged-line machinery in
 * `src/read/tagged.ts`; this module names the public ones.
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
 * @module effect-bib/Parse
 * @since 0.1.0
 */

export { parseBibtex } from "./read/bibtex.ts";
export { parseZoteroJson } from "./read/csl-json.ts";
export { parseCslYaml } from "./read/csl-yaml.ts";
export { parseCsv } from "./read/csv.ts";
export { detectFormat, ImportFormat, parseBibliographicFile } from "./read/file.ts";
export { parseMedline } from "./read/medline.ts";
export { parseRefer } from "./read/refer.ts";
export { parseRis } from "./read/ris.ts";
export {
  MAX_INPUT_LENGTH,
  MAX_RECORDS,
  type ParsedEntry,
  ParseMode,
  type ParseOptions,
  type ParseOutcome,
  type SkippedEntry,
  SkipReason,
  type SourcePosition,
} from "./read/shared.ts";
