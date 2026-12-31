/**
 * The shared surface of the file-format readers: the per-entry
 * {@link ParseOutcome} types, {@link ParseOptions} and its bounds, source
 * positions, and the record assembly ({@link toOutcome}) every reader runs
 * its fields through. The helpers marked internal are exported for the
 * readers in `src/read/` and the `./Xml` entry, not from the package root.
 *
 * @copyright Thomas Foster
 * @module effect-bib/read/shared
 * @since 0.3.1
 */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type * as Types from "effect/Types";
import {
  decodeArxiv,
  decodeDoi,
  decodeIsbn,
  decodeIssn,
  decodePmcid,
  decodePmid,
} from "../Identifiers.ts";
import { limitOr } from "../limits.ts";
import {
  type BiblioRecord,
  type CslItemType,
  dateFromYear,
  MAX_AUTHORS,
  MAX_TEXT_FIELD_LENGTH,
  type ProvenanceSource,
  type RecordIdentifiers,
  type RecordLimits,
  sanitiseText,
  sanitiseYear,
} from "../Record.ts";
import type { RawFields } from "../raw-fields.ts";

// ── Public surface ────────────────────────────────────────────────────

/**
 * The runtime schema for {@link SkipReason}.
 *
 * @since 0.4.0
 */
export const SkipReason = Schema.Literals([
  "no-identifier",
  "no-title",
  "malformed",
  "too-large",
  "truncated",
]);

/**
 * Why a source entry produced no importable record.
 *
 * @since 0.1.0
 */
export type SkipReason = typeof SkipReason.Type;

/**
 * Where an entry starts in its source: the offset (UTF-16 code units, from
 * 0) and the line and column (from 1) of its first character — a BibTeX
 * entry's `@`, an RIS record's `TY` tag, a CSV row's first cell.
 *
 * @since 0.1.0
 */
export interface SourcePosition {
  readonly offset: number;
  readonly line: number;
  readonly column: number;
}

/**
 * A source entry that did not yield a record, with the reason it was
 * dropped, and where the entry starts, `Option.none()` when the format has
 * no positions.
 *
 * @since 0.1.0
 */
export interface SkippedEntry {
  readonly outcome: "skipped";
  readonly reason: SkipReason;
  readonly position: Option.Option<SourcePosition>;
}

/**
 * A source entry that parsed into a {@link BiblioRecord}, and where the
 * entry starts, `Option.none()` when the format has no positions.
 *
 * @since 0.1.0
 */
export interface ParsedEntry {
  readonly outcome: "parsed";
  readonly record: BiblioRecord;
  readonly position: Option.Option<SourcePosition>;
  /** CFF's `preferred-citation` marker; absent for every other outcome. */
  readonly preferred?: boolean;
}

/**
 * The per-entry result of parsing one source entry.
 *
 * @since 0.1.0
 */
export type ParseOutcome = ParsedEntry | SkippedEntry;

/**
 * The default cap on the entries one input yields; parsing stops at the cap
 * and reports the tail as one `truncated` outcome, so a hostile file cannot
 * force unbounded work. {@link ParseOptions} sets it per call.
 *
 * @since 0.1.0
 */
export const MAX_RECORDS = 5000;

/**
 * The default cap on the raw input length, in UTF-16 code units. A longer
 * input is not read: it yields one `too-large` outcome. ~8 MB comfortably
 * holds tens of thousands of entries. {@link ParseOptions} sets it per call.
 *
 * @since 0.1.0
 */
export const MAX_INPUT_LENGTH = 8_000_000;

/**
 * The runtime schema for {@link ParseMode}.
 *
 * @since 0.4.0
 */
export const ParseMode = Schema.Literals(["import", "lenient"]);

/**
 * What a parser keeps: `import` applies the library-import policy (a title
 * and an ISBN or DOI, else a `no-title` / `no-identifier` skip); `lenient`
 * keeps every entry the format admits.
 *
 * @since 0.1.0
 */
export type ParseMode = typeof ParseMode.Type;

/**
 * How a parser reads one input: the {@link ParseMode} (default `import`),
 * and its bounds, each defaulting to today's constant — `maxRecords`
 * ({@link MAX_RECORDS}), `maxInputLength` ({@link MAX_INPUT_LENGTH}) and,
 * per record, `maxFieldLength` and `maxAuthors` ({@link RecordLimits}). A
 * non-positive or non-integer bound falls back to its default.
 *
 * `bibtexMarkup` (default `false`) keeps BibTeX's formatting as CSL
 * rich-text markup in text fields, where by default it is dropped:
 * `\emph{…}` / `\textit{…}` → `<i>…</i>`, `\textbf{…}` → `<b>…</b>`,
 * `\textsc{…}` → `<span style="font-variant:small-caps;">…</span>`,
 * `\textsuperscript{…}` / `\textsubscript{…}` → `<sup>` / `<sub>`, and a
 * case-protecting group, `{DNA}`, → `<span class="nocase">DNA</span>`. CSL
 * markup has no escape, so with it on a literal `<` in the BibTeX text is
 * written as `<span class="nocase"><</span>`: it reads back (with
 * {@link parseCslMarkup}, or any CSL processor) as the `<` it is, never as a
 * tag. Names, dates and identifiers are not affected.
 *
 * @since 0.1.0
 */
export interface ParseOptions extends RecordLimits {
  readonly mode?: ParseMode;
  readonly maxRecords?: number;
  readonly maxInputLength?: number;
  readonly bibtexMarkup?: boolean;
}

/**
 * {@link ParseOptions} with every default applied. Internal: shared with
 * the `./Xml` entry, not exported from the package.
 *
 * @category internal
 * @since 0.3.0
 */
export interface Settings {
  readonly lenient: boolean;
  readonly maxRecords: number;
  readonly maxInputLength: number;
  readonly maxFieldLength: number;
  readonly maxAuthors: number;
  readonly cslMarkup: boolean;
}

/**
 * Applies the defaults to a caller's options.
 *
 * @category internal
 * @since 0.3.0
 */
export function settings(options: ParseOptions): Settings {
  return {
    lenient: options.mode === "lenient",
    maxRecords: limitOr(Option.fromUndefinedOr(options.maxRecords), MAX_RECORDS),
    maxInputLength: limitOr(Option.fromUndefinedOr(options.maxInputLength), MAX_INPUT_LENGTH),
    maxFieldLength: limitOr(Option.fromUndefinedOr(options.maxFieldLength), MAX_TEXT_FIELD_LENGTH),
    maxAuthors: limitOr(Option.fromUndefinedOr(options.maxAuthors), MAX_AUTHORS),
    cslMarkup: options.bibtexMarkup === true,
  };
}

/** The one outcome for an input over the cap. */
/**
 * A skipped outcome that has no position yet ({@link at} adds one).
 *
 * @category internal
 * @since 0.7.0
 */
export const skipped = (reason: SkipReason): SkippedEntry => ({
  outcome: "skipped",
  reason,
  position: Option.none(),
});

/**
 * A parsed outcome that has no position yet ({@link at} adds one).
 *
 * @category internal
 * @since 0.7.0
 */
export const parsed = (record: BiblioRecord): ParsedEntry => ({
  outcome: "parsed",
  record,
  position: Option.none(),
});

const TOO_LARGE: readonly ParseOutcome[] = [skipped("too-large")];

/** The trailing outcome after the record cap. */
const TRUNCATED: ParseOutcome = skipped("truncated");

/**
 * Runs a parser over an input within its cap: `too-large` over it, else
 * the parser's outcomes.
 *
 * @category internal
 * @since 0.3.1
 */
export function withinInputCap(
  content: string,
  config: Settings,
  parse: (content: string, config: Settings) => ParseOutcome[],
): ParseOutcome[] {
  return content.length > config.maxInputLength ? [...TOO_LARGE] : parse(content, config);
}

/**
 * The first `maxRecords` of `items`, and whether any were left out.
 *
 * @category internal
 * @since 0.3.1
 */
export function capped<A>(items: readonly A[], config: Settings): readonly [A[], boolean] {
  return [items.slice(0, config.maxRecords), items.length > config.maxRecords];
}

/**
 * Appends the `truncated` outcome when entries were left out.
 *
 * @category internal
 * @since 0.3.1
 */
export const endOutcomes = (outcomes: ParseOutcome[], truncated: boolean): ParseOutcome[] =>
  truncated ? [...outcomes, TRUNCATED] : outcomes;

/** The offsets at which each line of `content` starts. */
function lineStarts(content: string): readonly number[] {
  return [
    0,
    ...Array.map(
      Array.fromIterable(content.matchAll(/\r\n?|\n/g)),
      (match) => match.index + match[0].length,
    ),
  ];
}

/** The index of the last line start at or before `offset` (a binary search over `[low, high]`). */
function lineIndex(starts: readonly number[], offset: number, low: number, high: number): number {
  if (low >= high) return low;
  const mid = Math.ceil((low + high) / 2);
  const start = starts[mid];
  return start !== undefined && start <= offset
    ? lineIndex(starts, offset, mid, high)
    : lineIndex(starts, offset, low, mid - 1);
}

/**
 * Line and column lookup for offsets into one input: the line starts are found once.
 *
 * @category internal
 * @since 0.3.0
 */
export function locator(content: string): (offset: number) => SourcePosition {
  const starts = lineStarts(content);
  return (offset) => {
    const line = lineIndex(starts, offset, 0, starts.length - 1);
    const start = starts[line];
    return { offset, line: line + 1, column: offset - (start ?? 0) + 1 };
  };
}

/**
 * An outcome with its entry's position.
 *
 * @category internal
 * @since 0.3.1
 */
export const at = (outcome: ParseOutcome, position: SourcePosition): ParseOutcome => ({
  ...outcome,
  position: Option.some(position),
});

// ── Shared record assembly ────────────────────────────────────────────

/** The subset of CSL string variables the parsers populate. */
type ParserStringVar =
  | "citation-key"
  | "publisher"
  | "container-title"
  | "volume"
  | "issue"
  | "page";

/**
 * Lifts a raw field bag into a single {@link ParseOutcome}, applying the
 * full untrusted-data discipline: sanitise the title, validate the
 * identifiers by checksum, and bound the optional fields. In `import` mode
 * a missing title skips as `no-title` and a missing dedup key (ISBN or DOI)
 * as `no-identifier`. The item type is taken verbatim when the format
 * supplies one, else inferred from the identifier (ISBN → book, DOI →
 * article-journal, neither → document).
 *
 * @category internal
 * @since 0.3.0
 */
export function toOutcome(
  fields: RawFields,
  source: ProvenanceSource,
  config: Settings,
): ParseOutcome {
  const title = sanitiseTitle(fields.title, fields.subtitle, config.maxFieldLength);
  if (Option.isNone(title) && !config.lenient) return skipped("no-title");
  const year = Option.flatMap(fields.year, (value) =>
    Predicate.isNumber(value) && value < 0 ? Option.some(value) : sanitiseYear(value),
  );
  const identifiers = assembleIdentifiers(fields);
  if (identifiers.isbn === undefined && identifiers.doi === undefined && !config.lenient) {
    return skipped("no-identifier");
  }

  const optional: Types.Mutable<Pick<BiblioRecord, "id" | "title" | "issued">> = {};
  const id = Option.flatMap(fields.id, (value): Option.Option<string | number> =>
    Predicate.isNumber(value) ? Option.some(value) : sanitiseText(value, config.maxFieldLength),
  );
  if (Option.isSome(id)) optional.id = id.value;
  if (Option.isSome(title)) optional.title = title.value;
  if (Option.isSome(year)) optional.issued = dateFromYear(year.value);
  const record: BiblioRecord = {
    type: Option.getOrElse(fields.type, (): CslItemType =>
      identifiers.isbn !== undefined
        ? "book"
        : identifiers.doi !== undefined
          ? "article-journal"
          : "document",
    ),
    ...optional,
    ...collectStringVars(fields, config.maxFieldLength),
    ...collectContributors(fields, config.maxAuthors),
    identifiers,
    provenance: { source },
  };
  return parsed(record);
}

/** Validates the raw identifiers into the branded sub-record, dropping what fails. */
function assembleIdentifiers(fields: RawFields): RecordIdentifiers {
  const identifiers: Types.Mutable<RecordIdentifiers> = {};
  const isbn = Option.flatMap(fields.isbn, decodeIsbn);
  if (Option.isSome(isbn)) identifiers.isbn = isbn.value;
  const doi = Option.flatMap(fields.doi, decodeDoi);
  if (Option.isSome(doi)) identifiers.doi = doi.value;
  const issn = Option.flatMap(fields.issn, decodeIssn);
  if (Option.isSome(issn)) identifiers.issn = issn.value;
  const pmid = Option.flatMap(fields.pmid, decodePmid);
  if (Option.isSome(pmid)) identifiers.pmid = pmid.value;
  const pmcid = Option.flatMap(fields.pmcid, decodePmcid);
  if (Option.isSome(pmcid)) identifiers.pmcid = pmcid.value;
  const arxiv = Option.flatMap(fields.arxiv, decodeArxiv);
  if (Option.isSome(arxiv)) identifiers.arxiv = arxiv.value;
  return identifiers;
}

/** Collects the sanitised CSL string variables a parser populated. */
function collectStringVars(
  fields: RawFields,
  maxFieldLength: number,
): Partial<Record<ParserStringVar, string>> {
  const strings: Partial<Record<ParserStringVar, string>> = {};
  const assign = (key: ParserStringVar, value: Option.Option<string>): void => {
    const clean = Option.flatMap(value, (text) => sanitiseText(text, maxFieldLength));
    if (Option.isSome(clean)) strings[key] = clean.value;
  };
  assign("citation-key", fields.citationKey);
  assign("publisher", fields.publisher);
  assign("container-title", fields.containerTitle);
  assign("volume", fields.volume);
  assign("issue", fields.issue);
  assign("page", fields.page);
  return strings;
}

/** Collects the bounded author / editor name lists. */
function collectContributors(
  fields: RawFields,
  maxAuthors: number,
): Partial<Pick<BiblioRecord, "author" | "editor">> {
  const contributors: Types.Mutable<Partial<Pick<BiblioRecord, "author" | "editor">>> = {};
  if (Array.isReadonlyArrayNonEmpty(fields.names)) {
    contributors.author = fields.names.slice(0, maxAuthors);
  }
  if (Array.isReadonlyArrayNonEmpty(fields.editors)) {
    contributors.editor = fields.editors.slice(0, maxAuthors);
  }
  return contributors;
}

/**
 * Sanitises the title, folding a subtitle in the `Title: Subtitle` shape
 * the OpenLibrary normaliser uses so both import paths agree.
 * `Option.none()` when there is no usable title.
 */
function sanitiseTitle(
  rawTitle: Option.Option<string>,
  rawSubtitle: Option.Option<string>,
  maxFieldLength: number,
): Option.Option<string> {
  const clean = (value: string): Option.Option<string> => sanitiseText(value, maxFieldLength);
  const base = Option.flatMap(rawTitle, clean);
  if (Option.isNone(base)) return Option.none();
  const subtitle = Option.flatMap(rawSubtitle, clean);
  return Option.isNone(subtitle) ? base : clean(`${base.value}: ${subtitle.value}`);
}

/**
 * The first value of `values` that `decode` accepts.
 *
 * @category internal
 * @since 0.3.0
 */
export const firstDecoded = (
  values: readonly string[],
  decode: (value: string) => Option.Option<unknown>,
): Option.Option<string> => Array.findFirst(values, (value) => Option.isSome(decode(value)));
