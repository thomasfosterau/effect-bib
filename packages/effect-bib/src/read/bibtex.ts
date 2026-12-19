/**
 * The BibTeX / BibLaTeX reader, built on the `src/bibtex/` scanner, LaTeX
 * decoder, name parser, dates and inheritance. Internal helpers stay private
 * to the format; the shared reading lives in `./shared.ts`.
 *
 * @copyright Thomas Foster
 * @module effect-bib/read/bibtex
 * @since 0.3.1
 */

import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import type { BibtexBudgets } from "../bibtex/budget.ts";
import { mapBibtexEntries } from "../bibtex/fields.ts";
import { resolveInheritance } from "../bibtex/inherit.ts";
import { scanBibtex } from "../bibtex/scan.ts";
import {
  at,
  endOutcomes,
  locator,
  type ParseOptions,
  type ParseOutcome,
  type Settings,
  settings,
  toOutcome,
  withinInputCap,
} from "./shared.ts";

/**
 * Parses a BibTeX or BibLaTeX document into per-entry {@link ParseOutcome}s.
 *
 * The whole document is read before any entry is mapped: `@string` macros
 * (and the predefined `jan` … `dec`) expand, with `#` concatenation, into
 * every value after their definition; `crossref` and `xdata` fill the fields
 * an entry lacks, with BibLaTeX's inheritance rules (a parent book's
 * `title` is an `@inbook`'s `booktitle`); `@xdata` and `@set` entries yield
 * no outcome. Each value is decoded from LaTeX to Unicode (`{\"o}` → `ö`,
 * `--` → `–`, `\emph{…}` → its text, grouping braces removed), names follow
 * BibTeX's rules (`von Last, Jr, First`, a braced corporate name as a
 * `literal`), and dates keep their month, day and range. Fields with a CSL
 * variable the record does not type (`shorttitle`, `keywords`, `type`, …)
 * land in `extra` under that CSL name, the rest under `tex.<field>`, and a
 * name list ending `and others` is recorded as `extra["tex.others"]`; only
 * `file` is dropped. The entry's key is the record's `id` and
 * `citation-key`, and each outcome carries the position of its entry's `@`.
 * In the default `import` mode an entry still needs a title and an ISBN or
 * DOI; in `lenient` mode every entry is a record.
 *
 * BibLaTeX's field semantics follow Pandoc's reading. The list fields
 * `publisher`, `location` / `address`, `institution` and `organization`
 * split at each top-level `and` and join with `; ` (`Routledge and Kegan
 * Paul` → `Routledge; Kegan Paul`); the publisher is every one of `school`,
 * `institution`, `organization`, `howpublished` and `publisher` present, in
 * that order. A multi-volume `@book` (one with a `maintitle`) takes the
 * `maintitle` as its `title` and its own title as the `volume-title`; a
 * contained entry (`@inbook`, `@incollection`, …) takes the `maintitle` as
 * its `container-title` and its `booktitle` as the `volume-title`.
 * `collection-title` is the `series` alone; `volume` and `part` read as
 * `7.2`. The localisation keys are spelled out (`type = {patentus}` → `U.S.
 * patent`, `pubstate = {inpress}` → `in press`, `series = {newseries}` →
 * `new series`, `series = {3}` → `3rd series`). The language is `langid`,
 * else the legacy `hyphenation`, else `language`, with a `langidopts`
 * `variant` setting a Babel language's region (`english` with
 * `variant=british` → `en-GB`). An `eprint` of type `arxiv` / `pubmed` and
 * the `pmid` / `pmcid` fields fill `identifiers` when they validate; `type`
 * fills `genre`, `eventtitle` fills `event-title`. Entry types map to CSL
 * types as Pandoc and citeproc-js map them.
 *
 * Brace nesting is capped at 32 levels (deeper nesting stops the scan like an
 * unbalanced tail). The scanner is a grammar in `@thomasfosterau/effect-parse`
 * combinators. With the `bibtexMarkup` option on, text fields keep BibTeX's
 * formatting as CSL markup (see {@link ParseOptions}); `toBibtex`
 * writes the same markup back as LaTeX, so the two round-trip.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import { parseBibtex } from "@thomasfosterau/effect-bib"
 *
 * // (Each entry on one line here only because a line-leading `@` would read
 * // as a JSDoc tag; a real file has the usual layout.)
 * const outcomes = parseBibtex([
 *   '@string{ups = "Oxford University Press"}',
 *   "@book{oxford, title = {The {Oxford} Handbook}, publisher = ups, location = {Oxford}, date = {2015-03}, isbn = {9780199695836}}",
 *   "@inbook{chapter, crossref = {oxford}, title = {Sch{\\\"o}n's Method}, author = {van der Berg, Anna and others}, pages = {1--20}, doi = {10.1093/oxfordhb/9780199695836.013.1}}",
 * ].join("\n"))
 *
 * const chapter = outcomes[1].outcome === "parsed" ? outcomes[1].record : undefined
 * assert.strictEqual(chapter?.title, "Schön's Method")
 * // Inherited from the crossref parent: its title as the container title.
 * assert.strictEqual(chapter?.["container-title"], "The Oxford Handbook")
 * assert.strictEqual(chapter?.publisher, "Oxford University Press")
 * assert.deepStrictEqual(chapter?.issued, { "date-parts": [[2015, 3]] })
 * assert.deepStrictEqual(chapter?.author, [{ family: "Berg", given: "Anna", "dropping-particle": "van der" }])
 * assert.deepStrictEqual(chapter?.extra, { "tex.others": ["author"] })
 * assert.strictEqual(chapter?.page, "1-20")
 * assert.strictEqual(chapter?.["citation-key"], "chapter")
 * assert.deepStrictEqual(outcomes[1].position, { offset: 168, line: 3, column: 1 })
 *
 * // A document's bibliography: no identifier needed.
 * const [thesis] = parseBibtex("@phdthesis{doe2020, title = {On Things}, author = {Doe, Jane}, school = {MIT}, year = 2020}", { mode: "lenient" })
 * assert.strictEqual(thesis.outcome === "parsed" ? thesis.record.genre : undefined, "PhD thesis")
 * ```
 *
 * @since 0.1.0
 */
export function parseBibtex(content: string, options: ParseOptions = {}): ParseOutcome[] {
  return withinInputCap(content, settings(options), (input, config) =>
    bibtexOutcomes(input, config, Option.none()),
  );
}

/** The outcomes of a BibTeX document within the cap, spending `budgets` when given, else fresh ones. */
function bibtexOutcomes(
  input: string,
  config: Settings,
  budgets: Option.Option<BibtexBudgets>,
): ParseOutcome[] {
  const scan = Option.match(budgets, {
    onNone: () => scanBibtex(input, config.maxRecords, config.maxInputLength),
    onSome: ({ macros }) => scanBibtex(input, config.maxRecords, config.maxInputLength, macros),
  });
  const entries = resolveInheritance(scan.entries);
  const position = locator(input);
  const mapped = Option.match(budgets, {
    onNone: () => mapBibtexEntries(entries, config),
    onSome: ({ decoded }) => mapBibtexEntries(entries, config, decoded),
  });
  const outcomes = Arr.map(
    Arr.zip(entries, mapped),
    ([entry, { fields, additions }]): ParseOutcome => {
      const outcome = toOutcome(fields, "bibtex", config);
      return at(
        outcome.outcome === "parsed"
          ? { outcome: "parsed", record: { ...outcome.record, ...additions } }
          : outcome,
        position(entry.offset),
      );
    },
  );
  return endOutcomes(outcomes, scan.truncated);
}

/**
 * `parseBibtex` for one document of a streamed parse: the same reading,
 * spending the stream's shared macro-expansion and decoding budgets rather
 * than fresh ones, so a stream of many small documents cannot claim a full
 * budget for each. Internal to the streaming front end: not exported from
 * the package.
 *
 * @category internal
 * @since 0.1.0
 */
export function parseBibtexDocument(
  content: string,
  options: ParseOptions,
  budgets: BibtexBudgets,
): ParseOutcome[] {
  return withinInputCap(content, settings(options), (input, config) =>
    bibtexOutcomes(input, config, Option.some(budgets)),
  );
}
