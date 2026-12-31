/**
 * Reading highlights: Kindle's `My Clippings.txt` and Readwise's CSV export,
 * read into {@link Highlight}s with the book each came from, under the same
 * untrusted-input bounds as the bibliographic parsers.
 *
 * @module effect-bib/Highlights
 * @since 0.3.0
 */

import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Struct from "effect/Struct";
import { limitOr } from "./limits.ts";
import type { MatchInput } from "./Dedup.ts";
import { locator, type SourcePosition } from "./read/shared.ts";
import { parseCsvLine, splitCsvRows } from "./read/csv.ts";
import {
  type CslName,
  cslNameDisplay,
  MAX_AUTHORS,
  parsePersonName,
  sanitiseText,
} from "./Record.ts";

/**
 * A span of a book: its first position and, for a range, its last.
 *
 * @since 0.3.0
 */
export interface HighlightRange<A> {
  readonly start: A;
  readonly end: Option.Option<A>;
}

/**
 * One reading highlight, or a note made without one, and the book it came
 * from. `location` is the Kindle location; `page` is text, since a page may
 * be a roman numeral. `highlightedAt` is ISO 8601 date-time text: local time
 * with no offset for Kindle, which records none, and as Readwise gives it.
 *
 * @since 0.3.0
 */
export interface Highlight {
  readonly kind: "highlight" | "note";
  readonly text: string;
  /** The reader's note on the highlight. */
  readonly note: Option.Option<string>;
  readonly title: Option.Option<string>;
  readonly authors: readonly CslName[];
  /** The book's Amazon id (ASIN), when the export carries one. */
  readonly asin: Option.Option<string>;
  readonly location: Option.Option<HighlightRange<number>>;
  readonly page: Option.Option<HighlightRange<string>>;
  readonly highlightedAt: Option.Option<string>;
  readonly color: Option.Option<string>;
  readonly tags: readonly string[];
  /** The export the highlight was read from. */
  readonly source: "kindle" | "readwise";
}

/**
 * The runtime schema for {@link HighlightSkipReason}.
 *
 * @since 0.4.0
 */
export const HighlightSkipReason = Schema.Literals([
  "bookmark",
  "no-text",
  "malformed",
  "too-large",
  "truncated",
]);

/**
 * Why an export entry produced no {@link Highlight}.
 *
 * @since 0.3.0
 */
export type HighlightSkipReason = typeof HighlightSkipReason.Type;

/**
 * The per-entry result of reading one export entry.
 *
 * @since 0.3.0
 */
export type HighlightOutcome =
  | {
      readonly outcome: "parsed";
      readonly highlight: Highlight;
      readonly position: SourcePosition;
    }
  | {
      readonly outcome: "skipped";
      readonly reason: HighlightSkipReason;
      /** Where the entry starts; `Option.none()` for an outcome about the whole file. */
      readonly position: Option.Option<SourcePosition>;
    };

/** A skipped outcome about the whole file. */
const skippedFile = (reason: HighlightSkipReason): HighlightOutcome => ({
  outcome: "skipped",
  reason,
  position: Option.none(),
});

/**
 * The bounds of one read, each defaulting as the bibliographic parsers'
 * do: `maxRecords` (5000 entries), `maxInputLength` (8 000 000 code
 * units), `maxTextLength` (20 000 per highlight or note) and `maxAuthors`.
 * A non-positive or non-integer bound falls back to its default.
 *
 * @since 0.3.0
 */
export interface HighlightOptions {
  readonly maxRecords?: number;
  readonly maxInputLength?: number;
  readonly maxTextLength?: number;
  readonly maxAuthors?: number;
}

/** The default cap on one highlight's or note's text. */
const MAX_HIGHLIGHT_LENGTH = 20_000;

/** {@link HighlightOptions} with every default applied. */
interface Bounds {
  readonly maxRecords: number;
  readonly maxInputLength: number;
  readonly maxTextLength: number;
  readonly maxAuthors: number;
}

const boundsOf = (options: HighlightOptions): Bounds => ({
  maxRecords: limitOr(Option.fromUndefinedOr(options.maxRecords), 5000),
  maxInputLength: limitOr(Option.fromUndefinedOr(options.maxInputLength), 8_000_000),
  maxTextLength: limitOr(Option.fromUndefinedOr(options.maxTextLength), MAX_HIGHLIGHT_LENGTH),
  maxAuthors: limitOr(Option.fromUndefinedOr(options.maxAuthors), MAX_AUTHORS),
});

/** Reads `entries` within the caps: `too-large` over the input cap, a trailing `truncated` past the record cap. */
function withinCaps<A>(
  content: string,
  options: HighlightOptions,
  split: (content: string, bounds: Bounds) => readonly A[],
  read: (entries: readonly A[], bounds: Bounds) => HighlightOutcome[],
): HighlightOutcome[] {
  const bounds = boundsOf(options);
  if (content.length > bounds.maxInputLength) return [skippedFile("too-large")];
  const entries = split(content, bounds);
  const outcomes = read(Array.take(entries, bounds.maxRecords), bounds);
  return entries.length > bounds.maxRecords ? [...outcomes, skippedFile("truncated")] : outcomes;
}

/** Authors as a reader app writes them (`A; B`, `A and B`, `A & B`), structured and bounded. */
const authorsOf = (raw: string, maxAuthors: number): CslName[] =>
  Array.take(
    Array.getSomes(
      // White space is collapsed first, so a separator never rescans a long run of it.
      Array.map(String.split(raw.replace(/\s+/g, " "), / ?; ?| and | ?& ?/), parsePersonName),
    ),
    maxAuthors,
  );

/** A highlight's text, whitespace collapsed and bounded; Kindle's clipping-limit placeholder is none. */
const highlightText = (raw: string, bounds: Bounds): Option.Option<string> =>
  Option.filter(
    sanitiseText(raw.replaceAll("\uFEFF", ""), bounds.maxTextLength),
    (text) => !/^<[^<>]*clipping limit[^<>]*>$/i.test(text),
  );

// ── Kindle ────────────────────────────────────────────────────────────

/** One Kindle entry: its text and the offset where it starts. */
interface KindleEntry {
  readonly text: string;
  readonly offset: number;
}

/** Splits a clippings file at its `==========` separator lines, dropping blank entries. */
function splitKindleEntries(content: string, bounds: Bounds): KindleEntry[] {
  const separators = Array.fromIterable(content.matchAll(/^==========[ \t]*(?:\r\n|\r|\n|$)/gm));
  const ends = [...Array.map(separators, (match) => match.index), content.length];
  const starts = [0, ...Array.map(separators, (match) => match.index + match[0].length)];
  const entries = Array.zipWith(starts, ends, (start, end) => {
    const text = content.slice(start, end);
    const lead = /^[\s\uFEFF]*/.exec(text)?.[0].length ?? 0;
    return { text: text.slice(lead), offset: start + lead };
  });
  // One past the cap, so the caller can tell the file went on.
  return Array.take(
    Array.filter(entries, (entry) => String.isNonEmpty(entry.text.trim())),
    bounds.maxRecords + 1,
  );
}

/** English month names and their abbreviations → month numbers. */
const MONTHS = HashMap.fromIterable(
  Array.flatMap(
    [
      "january",
      "february",
      "march",
      "april",
      "may",
      "june",
      "july",
      "august",
      "september",
      "october",
      "november",
      "december",
    ],
    (month, index) => [[month, index + 1] as const, [month.slice(0, 3), index + 1] as const],
  ),
);

const pad = (value: number): string => globalThis.String(value).padStart(2, "0");

/** The parts of a Kindle date, by regular-expression group name. */
type DateParts = Readonly<Record<string, string>>;

/** An ISO 8601 local date-time from its parts, when they make one. */
function isoDateTime(parts: DateParts): Option.Option<string> {
  // `month`, `day`, `year`, `hour` and `minute` are required groups, so always present.
  const group = (name: string): string => parts[name] ?? "";
  const meridiem = Option.map(Option.fromUndefinedOr(parts["meridiem"]), String.toUpperCase);
  return Option.flatMap(HashMap.get(MONTHS, group("month").toLowerCase()), (month) => {
    const day = Number(group("day"));
    const clock = Number(group("hour")) % (Option.isNone(meridiem) ? 24 : 12);
    const hours = Option.contains(meridiem, "PM") ? clock + 12 : clock;
    const second = parts["second"] ?? "00";
    return day >= 1 && day <= 31 && hours < 24 && Number(group("minute")) < 60
      ? Option.some(
          `${group("year")}-${pad(month)}-${pad(day)}T${pad(hours)}:${group("minute")}:${second}`,
        )
      : Option.none();
  });
}

const TIME = globalThis.String
  .raw`(?<hour>\d{1,2}):(?<minute>\d{2})(?::(?<second>\d{2}))?\s*(?<meridiem>[AP]M)?`;

/** Kindle's English dates: day first (`3 March 2020 14:05:12`) or month first (`March 3, 2020 2:05:12 PM`). */
const KINDLE_DATES = [
  new RegExp(
    globalThis.String.raw`(?<day>\d{1,2}) (?<month>[A-Za-z]+),? (?<year>\d{4}),? ${TIME}`,
    "i",
  ),
  new RegExp(
    globalThis.String
      .raw`(?<![A-Za-z])(?<month>[A-Za-z]+) (?<day>\d{1,2}), (?<year>\d{4}),? ${TIME}`,
    "i",
  ),
];

/** Kindle's English `Added on` date as an ISO 8601 local date-time. */
const kindleDate = (meta: string): Option.Option<string> =>
  Array.findFirst(KINDLE_DATES, (pattern) =>
    Option.flatMap(
      Option.flatMap(Option.fromNullishOr(pattern.exec(meta)), (match) =>
        Option.fromUndefinedOr(match.groups),
      ),
      isoDateTime,
    ),
  );

/** A location range; an abbreviated end (`1234-36`) takes the start's leading digits. */
function kindleLocation(meta: string): Option.Option<HighlightRange<number>> {
  return Option.flatMap(
    String.match(/\b(?:location|loc\.?)\s*(\d+)(?:\s*-\s*(\d+))?/i)(meta),
    (match) =>
      Option.map(Option.fromUndefinedOr(match[1]), (start) => {
        const end = Option.map(Option.fromUndefinedOr(match[2]), (tail) =>
          Number(
            tail.length < start.length ? start.slice(0, start.length - tail.length) + tail : tail,
          ),
        );
        return { start: Number(start), end };
      }),
  );
}

/** A page range, arabic or roman. */
function kindlePage(meta: string): Option.Option<HighlightRange<string>> {
  return Option.flatMap(
    String.match(/\bpage\s+([0-9]+|[ivxlcdm]+)(?:\s*-\s*([0-9]+|[ivxlcdm]+))?/i)(meta),
    (match) =>
      Option.map(Option.fromUndefinedOr(match[1]), (start) => ({
        start,
        end: Option.fromUndefinedOr(match[2]),
      })),
  );
}

/** The title line: the title, then the authors in the last parentheses. */
function kindleBook(
  line: string,
  bounds: Bounds,
): { readonly title: Option.Option<string>; readonly authors: CslName[] } {
  return Option.match(String.match(/^(.*)\(([^()]*)\)$/)(line.trimEnd()), {
    onNone: () => ({ title: sanitiseText(line), authors: [] }),
    onSome: (match) => ({
      title: sanitiseText(match[1] ?? ""),
      authors: authorsOf(match[2] ?? "", bounds.maxAuthors),
    }),
  });
}

/** Reads one Kindle entry: the title line, the `- Your …` line, a blank line, the text. */
function kindleOutcome(
  entry: KindleEntry,
  bounds: Bounds,
  position: (offset: number) => SourcePosition,
): HighlightOutcome {
  const at = position(entry.offset);
  const [titleLine, meta = "", ...rest] = String.split(entry.text, /\r\n|\r|\n/);
  if (!meta.trimStart().startsWith("-")) {
    return { outcome: "skipped", reason: "malformed", position: Option.some(at) };
  }
  if (/bookmark|lesezeichen|signet|marcador|segnalibro/i.test(meta)) {
    return { outcome: "skipped", reason: "bookmark", position: Option.some(at) };
  }
  const text = highlightText(Array.join(rest, "\n"), bounds);
  if (Option.isNone(text))
    return { outcome: "skipped", reason: "no-text", position: Option.some(at) };
  const book = kindleBook(titleLine, bounds);
  return {
    outcome: "parsed",
    position: at,
    highlight: {
      kind: /\b(?:note|notiz|nota)\b/i.test(meta) ? "note" : "highlight",
      text: text.value,
      note: Option.none(),
      title: book.title,
      authors: book.authors,
      asin: Option.none(),
      location: kindleLocation(meta),
      page: kindlePage(meta),
      highlightedAt: kindleDate(meta),
      color: Option.none(),
      tags: [],
      source: "kindle",
    },
  };
}

/** The highlight at `index` when it is a parsed highlight (not a note). */
const highlightAt = (
  outcomes: readonly HighlightOutcome[],
  index: number,
): Option.Option<Highlight> =>
  Option.flatMap(Array.get(outcomes, index), (outcome) =>
    outcome.outcome === "parsed" && outcome.highlight.kind === "highlight"
      ? Option.some(outcome.highlight)
      : Option.none(),
  );

/** Whether `note` annotates `highlight`: the same book, at a location within the highlight's range. */
function annotates(note: Highlight, highlight: Highlight): boolean {
  return (
    Option.makeEquivalence(String.Equivalence)(note.title, highlight.title) &&
    Option.match(Option.all([note.location, highlight.location]), {
      onNone: () => false,
      onSome: ([at, range]) =>
        at.start >= range.start && at.start <= Option.getOrElse(range.end, () => range.start),
    })
  );
}

/** The index of the highlight a note at `index` annotates: the one before it, else the one after. */
function noteTarget(outcomes: readonly HighlightOutcome[], index: number): Option.Option<number> {
  const outcome = outcomes[index];
  if (outcome?.outcome !== "parsed" || outcome.highlight.kind !== "note") return Option.none();
  const note = outcome.highlight;
  return Array.findFirst([index - 1, index + 1], (candidate) =>
    Option.exists(highlightAt(outcomes, candidate), (highlight) => annotates(note, highlight)),
  );
}

/**
 * Attaches each note to the highlight it annotates and drops the note's own
 * outcome; a note that annotates none stays a `note` highlight.
 */
function attachNotes(outcomes: readonly HighlightOutcome[]): HighlightOutcome[] {
  const targets = Array.map(outcomes, (_, index) => noteTarget(outcomes, index));
  const noteFor = (index: number): Option.Option<string> =>
    Option.flatMap(
      Array.findFirst([index - 1, index + 1], (candidate) =>
        Option.exists(Option.flatten(Array.get(targets, candidate)), (target) => target === index),
      ),
      (candidate) => {
        const outcome = outcomes[candidate];
        return outcome?.outcome === "parsed" ? Option.some(outcome.highlight.text) : Option.none();
      },
    );
  return Array.flatMap(outcomes, (outcome, index): HighlightOutcome[] => {
    if (Option.isSome(targets[index] ?? Option.none())) return [];
    if (outcome.outcome !== "parsed") return [outcome];
    const note = noteFor(index);
    return [
      Option.isSome(note)
        ? Struct.evolve(outcome, {
            highlight: (highlight) => Struct.evolve(highlight, { note: () => note }),
          })
        : outcome,
    ];
  });
}

/**
 * Reads a Kindle `My Clippings.txt` into per-entry {@link HighlightOutcome}s.
 * Entries are separated by `==========` lines. The first line of each is the
 * book (its title, then its authors in parentheses), the second the kind,
 * page, location and date (`- Your Highlight on page 12 | Location 180-182 |
 * Added on …`), and the rest the text. A note is attached to the highlight
 * it annotates (the one before or after it, in the same book, whose
 * location range holds the note's) and yields no outcome of its own; one
 * that annotates none is a highlight of kind `note`. Bookmarks are skipped,
 * as is an entry with no text or with Kindle's clipping-limit placeholder.
 * English dates become ISO 8601 local date-times; the kind and page are
 * also read in a few other languages. A byte order mark and CRLF line
 * endings are tolerated. Never throws.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import * as Option from "effect/Option"
 * import { parseKindleClippings } from "@thomasfosterau/effect-bib/Highlights"
 *
 * const clippings = [
 *   "Sapiens (Harari, Yuval Noah)",
 *   "- Your Highlight on page 12 | Location 180-182 | Added on Tuesday, 3 March 2020 14:05:12",
 *   "",
 *   "Culture tends to argue that it forbids only that which is unnatural.",
 *   "==========",
 * ].join("\n")
 *
 * const [outcome] = parseKindleClippings(clippings)
 * if (outcome.outcome !== "parsed") assert.fail()
 * assert.deepStrictEqual(outcome.highlight.title, Option.some("Sapiens"))
 * assert.deepStrictEqual(outcome.highlight.authors, [{ family: "Harari", given: "Yuval Noah" }])
 * assert.deepStrictEqual(outcome.highlight.highlightedAt, Option.some("2020-03-03T14:05:12"))
 * ```
 *
 * @since 0.3.0
 */
export function parseKindleClippings(
  content: string,
  options: HighlightOptions = {},
): HighlightOutcome[] {
  return withinCaps(content, options, splitKindleEntries, (entries, bounds) => {
    const position = locator(content);
    return attachNotes(Array.map(entries, (entry) => kindleOutcome(entry, bounds, position)));
  });
}

// ── Readwise ──────────────────────────────────────────────────────────

/** The Readwise export's columns, by their lower-cased header. */
const READWISE_COLUMNS = [
  "highlight",
  "book title",
  "book author",
  "amazon book id",
  "note",
  "color",
  "tags",
  "location type",
  "location",
  "highlighted at",
] as const;

type ReadwiseColumn = (typeof READWISE_COLUMNS)[number];

/** One CSV row's cells, read by Readwise column. */
type ReadwiseCell = (column: ReadwiseColumn) => Option.Option<string>;

/** Readwise's `Highlighted at` (`2021-03-04 05:06:07+00:00`) as ISO 8601. */
const readwiseDate = (value: string): Option.Option<string> =>
  Option.map(
    Option.liftPredicate(value, (text) =>
      /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?/.test(text),
    ),
    (text) => text.replace(" ", "T"),
  );

/** A one-position range. */
const pointRange = <A>(start: A): HighlightRange<A> => ({ start, end: Option.none() });

/** Reads one Readwise row. */
function readwiseOutcome(cell: ReadwiseCell, bounds: Bounds, at: SourcePosition): HighlightOutcome {
  const text = Option.flatMap(cell("highlight"), (value) => highlightText(value, bounds));
  if (Option.isNone(text))
    return { outcome: "skipped", reason: "no-text", position: Option.some(at) };
  const locationType = Option.map(cell("location type"), String.toLowerCase);
  const location = Option.flatMap(cell("location"), (value) =>
    Option.liftPredicate(value, (digits) => /^\d+$/.test(digits)),
  );
  return {
    outcome: "parsed",
    position: at,
    highlight: {
      kind: "highlight",
      text: text.value,
      note: Option.flatMap(cell("note"), (value) => sanitiseText(value, bounds.maxTextLength)),
      title: Option.flatMap(cell("book title"), (value) => sanitiseText(value)),
      authors: Option.match(cell("book author"), {
        onNone: () => [],
        onSome: (value) => authorsOf(value, bounds.maxAuthors),
      }),
      asin: Option.flatMap(cell("amazon book id"), (value) => sanitiseText(value)),
      location: Option.contains(locationType, "location")
        ? Option.map(location, (value) => pointRange(Number(value)))
        : Option.none(),
      page: Option.contains(locationType, "page")
        ? Option.map(location, pointRange)
        : Option.none(),
      highlightedAt: Option.flatMap(cell("highlighted at"), readwiseDate),
      color: Option.flatMap(cell("color"), (value) => sanitiseText(value)),
      tags: Option.match(cell("tags"), {
        onNone: () => [],
        onSome: (value) =>
          Array.getSomes(Array.map(String.split(value, ","), (tag) => sanitiseText(tag))),
      }),
      source: "readwise",
    },
  };
}

/**
 * Reads a Readwise CSV export into per-row {@link HighlightOutcome}s. The
 * header row names the columns (`Highlight`, `Book Title`, `Book Author`,
 * `Amazon Book ID`, `Note`, `Color`, `Tags`, `Location Type`, `Location`,
 * `Highlighted at`, in any order and case); a file whose header has no
 * `Highlight` column is one `malformed` outcome. `Location` is a location
 * or a page as `Location Type` says; other kinds (an article's order) are
 * left out. Readwise gathers Kobo's, Apple Books' and other readers'
 * highlights, so this reads theirs too. Never throws.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import * as Option from "effect/Option"
 * import { parseReadwiseCsv } from "@thomasfosterau/effect-bib/Highlights"
 *
 * const csv = [
 *   "Highlight,Book Title,Book Author,Amazon Book ID,Note,Color,Tags,Location Type,Location,Highlighted at,Document tags",
 *   '"Culture tends to argue that it forbids only that which is unnatural.",Sapiens,Yuval Noah Harari,B00ICN066A,,yellow,,location,180,2021-03-04 05:06:07+00:00,',
 * ].join("\n")
 *
 * const [outcome] = parseReadwiseCsv(csv)
 * if (outcome.outcome !== "parsed") assert.fail()
 * assert.deepStrictEqual(outcome.highlight.asin, Option.some("B00ICN066A"))
 * assert.deepStrictEqual(outcome.highlight.location, Option.some({ start: 180, end: Option.none() }))
 * ```
 *
 * @since 0.3.0
 */
export function parseReadwiseCsv(
  content: string,
  options: HighlightOptions = {},
): HighlightOutcome[] {
  const position = locator(content);
  const rows = splitCsvRows(content.replace(/^\uFEFF/, " "), boundsOf(options).maxRecords + 1);
  const header = Array.map(
    parseCsvLine(
      Option.getOrElse(
        Option.map(Array.head(rows), (row) => row.text),
        () => "",
      ),
    ),
    (cell) => cell.trim().toLowerCase(),
  );
  const columns = HashMap.fromIterable(Array.map(header, (name, index) => [name, index] as const));
  if (Option.isNone(HashMap.get(columns, "highlight"))) {
    return content.length > boundsOf(options).maxInputLength
      ? [skippedFile("too-large")]
      : [skippedFile("malformed")];
  }
  return withinCaps(
    content,
    options,
    () => rows.slice(1),
    (body, bounds) =>
      Array.map(body, (row) => {
        const cells = parseCsvLine(row.text);
        const cell: ReadwiseCell = (column) =>
          Option.flatMap(HashMap.get(columns, column), (index) =>
            Option.filter(Option.map(Array.get(cells, index), String.trim), String.isNonEmpty),
          );
        return readwiseOutcome(cell, bounds, position(row.offset));
      }),
  );
}

// ── Matching ──────────────────────────────────────────────────────────

/**
 * The book a highlight came from, as a {@link MatchInput}, to find its
 * stored record with `bestConfidentMatch` / `scoreMatch`.
 *
 * @since 0.3.0
 */
export function highlightMatchInput(highlight: Highlight): MatchInput {
  return {
    title: Option.getOrElse(highlight.title, () => ""),
    authors: Array.getSomes(Array.map(highlight.authors, cslNameDisplay)),
  };
}
