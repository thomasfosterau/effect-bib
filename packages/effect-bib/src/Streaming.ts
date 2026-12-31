/**
 * Effect and `Stream` front ends for the file parsers: the same reading as
 * {@link parseBibliographicFile}, with an over-cap input as a typed
 * {@link InputTooLarge} failure rather than a `too-large` outcome, and a
 * streaming reader that takes a large file as text chunks and emits each
 * entry's outcome as soon as the entry is complete, so the whole file never
 * has to be in memory.
 *
 * @copyright Thomas Foster
 * @module effect-bib/Streaming
 * @since 0.1.0
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as MutableHashMap from "effect/MutableHashMap";
import * as MutableHashSet from "effect/MutableHashSet";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import type { Budget } from "./bibtex/budget.ts";
import { DECODED_SOURCE_FACTOR } from "./bibtex/fields.ts";
import { parentKeys, resolveInheritance } from "./bibtex/inherit.ts";
import {
  type BibtexEntry,
  initialMacros,
  type Macros,
  MIN_MACRO_EXPANSION,
  nextBlock,
  readBlock,
} from "./bibtex/scan.ts";
import { rowBreak } from "./csv-rows.ts";
import { limitOr } from "./limits.ts";
import { LINE_BREAK } from "./lines.ts";
import {
  at,
  MAX_INPUT_LENGTH,
  MAX_RECORDS,
  type ParseOptions,
  type ParseOutcome,
  settings,
  type SourcePosition,
  skipped,
} from "./read/shared.ts";
import { type ImportFormat, parseBibliographicFile } from "./read/file.ts";
import { bibtexOutcomes } from "./read/bibtex.ts";
import { parseCsv } from "./read/csv.ts";
import { parseRis } from "./read/ris.ts";

/**
 * An input longer than the parse's `maxInputLength`: for
 * {@link parseBibliographic}, the whole input; for
 * {@link parseBibliographicStream}, the text it must hold at once (one entry,
 * with the macros and cross-referenced parents it carries).
 *
 * @since 0.1.0
 */
export class InputTooLarge extends Schema.TaggedError<
  InputTooLarge,
  { readonly brand: unique symbol }
>()("InputTooLarge", {
  format: Schema.String,
  maxInputLength: Schema.Finite,
  message: Schema.String,
}) {}

/** The failure for an input over `limit`. */
const tooLarge = (format: ImportFormat, limit: number): InputTooLarge =>
  new InputTooLarge({
    format,
    maxInputLength: limit,
    message: `The ${format} input is longer than ${limit} characters`,
  });

/** The caller's input cap, defaulted. */
const inputCap = (options: ParseOptions): number =>
  limitOr(Option.fromUndefinedOr(options.maxInputLength), MAX_INPUT_LENGTH);

/**
 * Parses a whole bibliographic file, as {@link parseBibliographicFile} does,
 * as an `Effect` that fails with {@link InputTooLarge} when the input is
 * over `options.maxInputLength` (instead of yielding one `too-large`
 * outcome). Every other outcome, `skipped` and `truncated` included, is
 * returned as the pure parser returns it.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import * as Effect from "effect/Effect"
 * import * as Exit from "effect/Exit"
 * import { parseBibliographic } from "@thomasfosterau/effect-bib/Streaming"
 *
 * const ris = "TY  - BOOK\nTI  - Sapiens\nSN  - 9780062316097\nER  - "
 * const outcomes = Effect.runSync(parseBibliographic(ris, "ris"))
 * assert.strictEqual(outcomes[0].outcome, "parsed")
 *
 * const exit = Effect.runSyncExit(parseBibliographic(ris, "ris", { maxInputLength: 10 }))
 * assert.ok(Exit.isFailure(exit))
 * ```
 *
 * @since 0.1.0
 */
export const parseBibliographic = (
  content: string,
  format: ImportFormat,
  options: ParseOptions = {},
): Effect.Effect<ParseOutcome[], InputTooLarge> =>
  Effect.suspend(() =>
    content.length > inputCap(options)
      ? Effect.fail(tooLarge(format, inputCap(options)))
      : Effect.succeed(parseBibliographicFile(content, format, options)),
  );

// ── Splitting a stream into entries ───────────────────────────────────

/** One complete entry of the input: its text and where it starts. */
interface Unit {
  readonly text: string;
  readonly position: SourcePosition;
}

/** The start of an input. */
const START: SourcePosition = { offset: 0, line: 1, column: 1 };

/** Where in the buffer the next entry runs: `[start, end)`; `None` when it is not complete yet. */
type Finder = (buffer: string, final: boolean) => Option.Option<readonly [number, number]>;

/** The input not yet split, and where its first character sits in the whole input. */
interface Buffered {
  readonly text: string;
  readonly position: SourcePosition;
  /** The buffer length at the last failed attempt; the next waits until it has grown by half. */
  readonly tried: number;
}

/** The position after `text`, starting from `from` (CRLF, CR and LF each end a line). */
function advance(from: SourcePosition, text: string): SourcePosition {
  const breaks = Array.fromIterable(text.matchAll(/\r\n?|\n/g));
  return Option.match(Array.last(breaks), {
    onNone: () => ({
      ...from,
      offset: from.offset + text.length,
      column: from.column + text.length,
    }),
    onSome: (last) => ({
      offset: from.offset + text.length,
      line: from.line + breaks.length,
      column: text.length - (last.index + last[0].length) + 1,
    }),
  });
}

/** The complete entries at the front of the buffer, and what is left. */
function split(
  buffered: Buffered,
  find: Finder,
  final: boolean,
): readonly [units: Unit[], rest: Buffered] {
  // Each step finds one entry in what the last one left, so the entries are
  // as many as the buffer holds and the search resumes where each ended.
  const steps = Array.unfold({ text: buffered.text, position: buffered.position }, (state) =>
    Option.map(find(state.text, final), ([start, end]) => {
      const position = advance(state.position, state.text.slice(0, start));
      const text = state.text.slice(start, end);
      const next = { text: state.text.slice(end), position: advance(position, text) };
      return [{ unit: { text, position }, next }, next] as const;
    }),
  );
  const left = Option.match(Array.last(steps), {
    onNone: () => ({ text: buffered.text, position: buffered.position }),
    onSome: (last) => last.next,
  });
  return [steps.map((entry) => entry.unit), { ...left, tried: left.text.length }];
}

/** No entry in the buffer: at the end, the rest is consumed (an empty span past it); before it, wait. */
const nothingLeft = (buffer: string, final: boolean): Option.Option<readonly [number, number]> =>
  final && String.isNonEmpty(buffer) ? Option.some([buffer.length, buffer.length]) : Option.none();

/** A BibTeX block, as the whole-document scan finds it: that scan stops at an unbalanced one. */
const findBibtex: Finder = (buffer, final) =>
  Option.match(nextBlock(buffer, 0), {
    onNone: () => nothingLeft(buffer, final),
    onSome: (block) => Option.some([block.offset, block.offset + block.text.length] as const),
  });

/** The start of an RIS record; a file's byte order mark may come first. */
const RIS_START = /(?<![^\r\n])\uFEFF?TY[^\S\r\n]{2}-/g;

/** The end of an RIS record: its `ER` line, or the next record's start. */
const RIS_END = new RegExp(
  globalThis.String
    .raw`(?<![^\r\n])(?:ER[^\S\r\n]{2}-[^\r\n]*${LINE_BREAK}|(\uFEFF?TY[^\S\r\n]{2}-))`,
  "g",
);

/** An RIS record: from its `TY` line to the end of its `ER` line, or to the next `TY`. */
const findRis: Finder = (buffer, final) => {
  RIS_START.lastIndex = 0;
  const start = RIS_START.exec(buffer);
  if (start === null) return nothingLeft(buffer, final);
  RIS_END.lastIndex = start.index + 1;
  const end = RIS_END.exec(buffer);
  if (end === null)
    return final ? Option.some([start.index, buffer.length] as const) : Option.none();
  return Option.some([
    start.index,
    end[1] !== undefined ? end.index : end.index + end[0].length,
  ] as const);
};

/** A line break followed by a blank line. */
const PARAGRAPH_END = new RegExp(globalThis.String.raw`${LINE_BREAK}[^\S\r\n]*${LINE_BREAK}`, "g");

/**
 * A paragraph of a tagged-line format (MEDLINE, Refer): from its first
 * non-blank line to the end of its last, without the line break. Complete
 * once a blank line follows it.
 */
const findParagraph: Finder = (buffer, final) => {
  const start = /\S/.exec(buffer);
  if (start === null) return nothingLeft(buffer, final);
  const lineStart =
    Math.max(buffer.lastIndexOf("\n", start.index), buffer.lastIndexOf("\r", start.index)) + 1;
  PARAGRAPH_END.lastIndex = start.index;
  const end = PARAGRAPH_END.exec(buffer);
  if (end === null) return final ? Option.some([lineStart, buffer.length] as const) : Option.none();
  return Option.some([lineStart, end.index] as const);
};

/** The end of the CSV row starting at `from` (past its line break), quotes spanning lines; `None` when open. */
const rowEnd = (text: string, from: number): Option.Option<number> =>
  Option.map(rowBreak(text, from), ([, end]) => end);

/** A CSV row (the header included), with its line break. */
const findCsv: Finder = (buffer, final) => {
  if (String.isEmpty(buffer)) return Option.none();
  return Option.match(rowEnd(buffer, 0), {
    onNone: () => (final ? Option.some([0, buffer.length] as const) : Option.none()),
    onSome: (end) => Option.some([0, end] as const),
  });
};

/** The whole input as one unit, at its end: CSL-JSON and CSL YAML are read whole. */
const findWhole: Finder = (buffer, final) =>
  final && String.isNonEmpty(buffer) ? Option.some([0, buffer.length] as const) : Option.none();

// ── Reading entries ───────────────────────────────────────────────────

/** How many cross-referenceable entries a BibTeX stream keeps for later children. */
const PARENT_WINDOW = 1000;

/** How many children a BibTeX stream holds back waiting for a parent that comes later. */
const MAX_PENDING = 1000;

/**
 * How much text a BibTeX stream's parents may come to, counted once for each
 * batch that reads them, as a multiple of the input read (plus one input
 * cap). Past it entries are read without their parents, as an inherited field
 * is once the whole-file parse's decoding budget is spent.
 */
const CONTEXT_FACTOR = 4;

/** A BibTeX entry as read, and what the stream needs to place it. */
interface Entry {
  readonly entry: BibtexEntry;
  readonly position: SourcePosition;
  /** The length of its source text. */
  readonly length: number;
  /** The keys it takes fields from. */
  readonly parents: readonly string[];
}

/** The stream's state between chunks. */
interface State {
  buffered: Buffered;
  /** Records emitted so far, and whether the record cap has been reached. */
  emitted: number;
  done: boolean;
  /** CSV: the header row, once read. */
  header: Option.Option<string>;
  /** BibTeX: the macros defined so far. */
  readonly macros: Macros;
  /** BibTeX: recent entries, oldest first, for children that cross-reference them. */
  parents: Entry[];
  /**
   * BibTeX: the entry each key resolves to, the first in the window under
   * that key, as the whole-file parse takes the first entry with a key.
   */
  readonly parentIndex: MutableHashMap.MutableHashMap<string, Entry>;
  /** BibTeX: the parents' total length. */
  parentLength: number;
  /** BibTeX: children waiting for a parent not yet seen. */
  pending: Entry[];
  /** BibTeX: the decoding budget, shared across the stream. */
  readonly decoded: Budget;
  /** The input read so far, and the parents' text re-read so far (both in characters). */
  seen: number;
  contextSpent: number;
}

/**
 * Parses a document assembled from `context` (a CSV header: read, but not
 * reported) and `units`, and maps each outcome back
 * to its unit's position in the input. An outcome that does not start a
 * unit (one from the context) is dropped. `separator` must end a unit in the
 * format: a line break, or a blank line where paragraphs are the entries.
 */
function parseUnits(
  context: string,
  units: readonly Unit[],
  parse: (document: string) => ParseOutcome[],
  separator = "\n",
): ParseOutcome[] {
  // Each unit's start in the document, looked up by offset: one entry per
  // unit, so finding an outcome's unit costs the same however many there are.
  const starts = MutableHashMap.empty<number, Unit>();
  Array.reduce(units, context.length, (offset, unit) => {
    MutableHashMap.set(starts, offset, unit);
    return offset + unit.text.length + separator.length;
  });
  const document = `${context}${units.map((unit) => unit.text).join(separator)}`;
  return Array.getSomes(
    Array.map(parse(document), (outcome) =>
      Option.map(
        Option.flatMap(outcome.position, ({ offset }) => MutableHashMap.get(starts, offset)),
        (unit) => at(outcome, unit.position),
      ),
    ),
  );
}

/**
 * The parse options for one assembled document: the caller's, with the
 * record and length caps set to the document's own length. The stream
 * applies the caller's caps itself (the record cap over the stream, the
 * input cap to the text it holds).
 */
const documentOptions = (options: ParseOptions, document: string): ParseOptions => ({
  ...options,
  maxRecords: Math.max(1, document.length),
  maxInputLength: Math.max(1, document.length),
});

/** The key an entry is looked up by. */
const keyOf = ({ entry }: Entry): string => entry.key.toLowerCase();

/** The entries `keys` reach through the window, transitively, each once. */
function reachable(
  state: State,
  keys: readonly string[],
  visited: MutableHashSet.MutableHashSet<string>,
): Entry[] {
  const found = Array.getSomes(
    Array.map(keys, (key) => {
      if (MutableHashSet.has(visited, key)) return Option.none();
      MutableHashSet.add(visited, key);
      return MutableHashMap.get(state.parentIndex, key);
    }),
  );
  return Array.isReadonlyArrayEmpty(found)
    ? []
    : [
        ...found,
        ...reachable(
          state,
          found.flatMap((parent) => parent.parents),
          visited,
        ),
      ];
}

/** Remembers an entry as a possible parent, dropping the oldest past the window (by count and by length). */
function remember(state: State, parent: Entry, cap: number): void {
  const key = keyOf(parent);
  state.parents.push(parent);
  if (!MutableHashMap.has(state.parentIndex, key))
    MutableHashMap.set(state.parentIndex, key, parent);
  state.parentLength += parent.length;
  // The oldest parents leave until the window is within both bounds: the
  // count bound is plain arithmetic, the length bound depends on how long
  // the oldest are, so they are counted only while the window is too long.
  const overCount = Math.max(0, state.parents.length - PARENT_WINDOW);
  const overLength =
    state.parentLength > cap
      ? Array.unfold({ count: 0, length: state.parentLength }, ({ count, length }) =>
          Option.filter(Option.fromUndefinedOr(state.parents[count]), () => length > cap).pipe(
            Option.map(
              (oldest) =>
                [count + 1, { count: count + 1, length: length - oldest.length }] as const,
            ),
          ),
        ).length
      : 0;
  const evicted = state.parents.splice(0, Math.max(overCount, overLength));
  state.parentLength -= totalLength(evicted);
  Array.forEach(evicted, (gone) => {
    const goneKey = keyOf(gone);
    if (
      Option.exists(MutableHashMap.get(state.parentIndex, goneKey), (indexed) => indexed === gone)
    )
      // The key falls back to its next entry still in the window (a scan of at most the window).
      Option.match(
        Array.findFirst(state.parents, (entry) => keyOf(entry) === goneKey),
        {
          onNone: () => MutableHashMap.remove(state.parentIndex, goneKey),
          onSome: (next) => MutableHashMap.set(state.parentIndex, goneKey, next),
        },
      );
  });
}

/** The total source length of some entries. */
const totalLength = (entries: readonly Entry[]): number =>
  Array.reduce(entries, 0, (sum, entry) => sum + entry.length);

/** True when every key in `keys`, and every key those entries link to in turn, has been seen. */
const resolved = (
  state: State,
  keys: readonly string[],
  visited: MutableHashSet.MutableHashSet<string> = MutableHashSet.empty(),
): boolean =>
  keys.every((key) => {
    if (MutableHashSet.has(visited, key)) return true;
    MutableHashSet.add(visited, key);
    return Option.exists(MutableHashMap.get(state.parentIndex, key), (parent) =>
      resolved(state, parent.parents, visited),
    );
  });

/** Reads a complete block: a `@string` joins the stream's macros, an entry its window. */
function readUnit(state: State, unit: Unit, cap: number): Option.Option<Entry> {
  return Option.flatMap(nextBlock(unit.text, 0), (block) =>
    Option.map(readBlock(block, state.macros), (read) => {
      const entry: Entry = {
        entry: { ...read, offset: unit.position.offset },
        position: unit.position,
        length: unit.text.length,
        parents: parentKeys(read),
      };
      remember(state, entry, cap);
      return entry;
    }),
  );
}

/** Reads a batch of complete BibTeX blocks, holding back children whose parent has not come yet. */
function readBibtex(
  state: State,
  units: readonly Unit[],
  options: ParseOptions,
  final: boolean,
): ParseOutcome[] {
  const cap = inputCap(options);
  const entries = Array.getSomes(Array.map(units, (unit) => readUnit(state, unit, cap)));
  const [ready, waiting] = Array.partition([...state.pending, ...entries], (entry) =>
    final || resolved(state, entry.parents) ? Result.succeed(entry) : Result.fail(entry),
  );
  // Past the bound, the oldest waiting children are read without their parent.
  const overflow = Math.max(0, waiting.length - MAX_PENDING);
  state.pending = waiting.slice(overflow);
  const batch = Array.sortWith(
    [...ready, ...waiting.slice(0, overflow)],
    ({ position }) => position.offset,
    Order.Number,
  );
  const affordable = state.contextSpent <= CONTEXT_FACTOR * (state.seen + cap);
  const parents = affordable
    ? reachable(
        state,
        batch.flatMap((entry) => entry.parents),
        MutableHashSet.empty(),
      )
    : [];
  state.contextSpent += totalLength(parents);
  const positions = MutableHashMap.fromIterable(
    Array.map(batch, ({ position }) => [position.offset, position] as const),
  );
  const resolvedEntries = resolveInheritance(
    batch.map(({ entry }) => entry),
    parents.map(({ entry }) => entry),
  );
  return Array.getSomes(
    Array.zipWith(
      resolvedEntries,
      bibtexOutcomes(resolvedEntries, settings(options), state.decoded),
      (entry, outcome) =>
        Option.map(MutableHashMap.get(positions, entry.offset), (position) =>
          at(outcome, position),
        ),
    ),
  );
}

/** Reads a batch of complete RIS records. */
const readRis = (units: readonly Unit[], options: ParseOptions): ParseOutcome[] =>
  parseUnits("", units, (document) => parseRis(document, documentOptions(options, document)));

/** A CSV row without the line break that ends it. */
const rowText = (row: Unit): Unit => ({ ...row, text: row.text.replace(ROW_END, "") });

/** The line break at the end of a CSV row. */
const ROW_END = new RegExp(`${LINE_BREAK}$`);

/** Reads a batch of complete CSV rows, the first non-empty row of the input being the header. */
function readCsv(state: State, units: readonly Unit[], options: ParseOptions): ParseOutcome[] {
  const rows = Array.map(units, rowText).filter((row) => String.isNonEmpty(row.text));
  const [header, ...body] = rows;
  if (Option.isSome(state.header)) return readRows(state.header.value, rows, options);
  if (header === undefined) return [];
  const probe = parseCsv(header.text, documentOptions(options, header.text));
  if (Array.isArrayNonEmpty(probe)) {
    state.done = true;
    return probe;
  }
  const context = `${header.text}\n`;
  state.header = Option.some(context);
  return readRows(context, body, options);
}

/** Reads CSV rows under their header. */
const readRows = (header: string, rows: readonly Unit[], options: ParseOptions): ParseOutcome[] =>
  parseUnits(header, rows, (document) => parseCsv(document, documentOptions(options, document)));

/** One step of the stream: the outcomes of the entries a chunk completed, or the failure. */
type Step = Result.Result<ParseOutcome, InputTooLarge>;

/** Applies the record cap to a batch's outcomes, ending the stream with `truncated` once it is reached. */
function capRecords(state: State, outcomes: readonly ParseOutcome[], maxRecords: number): Step[] {
  const room = Math.max(0, maxRecords - state.emitted);
  const kept = outcomes.slice(0, room);
  state.emitted += kept.length;
  const truncated = outcomes.length > room;
  if (truncated) state.done = true;
  return [
    ...kept.map((outcome) => Result.succeed(outcome)),
    ...(truncated ? [Result.succeed<ParseOutcome>(skipped("truncated"))] : []),
  ];
}

/** Each format's entry finder: BibTeX, RIS, CSV, MEDLINE and Refer entry by entry, the rest whole. */
const finder = (format: ImportFormat): Finder =>
  format === "bibtex"
    ? findBibtex
    : format === "ris"
      ? findRis
      : format === "csv"
        ? findCsv
        : format === "medline" || format === "refer"
          ? findParagraph
          : findWhole;

/** Reads the complete units a step found, by format. */
function readUnits(
  state: State,
  format: ImportFormat,
  units: readonly Unit[],
  options: ParseOptions,
  final: boolean,
): ParseOutcome[] {
  const present = units.filter((unit) => String.isNonEmpty(unit.text));
  if (format === "bibtex") return readBibtex(state, present, options, final);
  if (format === "ris") return readRis(present, options);
  if (format === "medline" || format === "refer")
    return parseUnits(
      "",
      present,
      (document) => parseBibliographicFile(document, format, documentOptions(options, document)),
      "\n\n",
    );
  if (format === "csv") return readCsv(state, units, options);
  // CSL-JSON / CSL YAML: the one unit is the whole input, within the cap.
  return present.flatMap((unit) => parseBibliographicFile(unit.text, format, options));
}

/** Feeds one chunk (or the end of the input) through the splitter and the format's reader. */
function step(
  state: State,
  format: ImportFormat,
  options: ParseOptions,
  chunk: string,
  final: boolean,
): Step[] {
  if (state.done) return [];
  const cap = inputCap(options);
  const text = state.buffered.text + chunk;
  if (text.length > cap) {
    state.done = true;
    return [Result.fail(tooLarge(format, cap))];
  }
  // The shared budgets grow with the input read, as a whole-file parse's
  // scale with its input.
  state.seen += chunk.length;
  state.macros.budget.remaining += chunk.length;
  state.decoded.remaining += DECODED_SOURCE_FACTOR * chunk.length;
  // Wait for more input until the buffer has grown by half since the last
  // attempt, so a long entry arriving in small chunks is scanned a bounded
  // number of times.
  if (!final && text.length < state.buffered.tried * 1.5) {
    state.buffered = { ...state.buffered, text };
    return [];
  }
  // A `\r` that ends the buffer may be the first half of a CRLF whose `\n` is
  // in the next chunk: it is held back, so the pair is one line break (as in
  // a whole-file parse) and never a bare-CR break followed by a bare-LF one.
  const holdsCr = !final && text.endsWith("\r");
  const [units, remainder] = split(
    { ...state.buffered, text: holdsCr ? text.slice(0, -1) : text },
    finder(format),
    final,
  );
  const rest = holdsCr ? { ...remainder, text: `${remainder.text}\r` } : remainder;
  state.buffered = rest;
  // Parents are bounded apart (by count and length); this is the rest of
  // what the stream holds.
  const held = rest.text.length + state.macros.length + totalLength(state.pending);
  if (held > cap) {
    state.done = true;
    return [Result.fail(tooLarge(format, cap))];
  }
  return capRecords(
    state,
    readUnits(state, format, units, options, final),
    limitOr(Option.fromUndefinedOr(options.maxRecords), MAX_RECORDS),
  );
}

/**
 * Parses a bibliographic file that arrives as a stream of text chunks,
 * emitting each entry's {@link ParseOutcome} once the entry is complete, so
 * a large file never has to be in memory at once. BibTeX, RIS, CSV, MEDLINE
 * and Refer stream entry by entry; CSL-JSON and CSL YAML are read whole once the
 * stream ends. Outcomes and their positions are those
 * {@link parseBibliographicFile} gives, with these differences:
 *
 * - **BibTeX `@string` macros** are carried forward, so a macro applies to
 *   every entry after its definition, as in the whole-file parse.
 * - **`crossref` / `xdata`**: a child whose parent has already passed is read
 *   with it from a window of the last 1000 entries (fewer when they are
 *   long: the window holds at most `maxInputLength` characters); a child
 *   whose parent is still to come waits for it (at most 1000 children wait;
 *   past that the oldest are read without their parent), so it is emitted
 *   once the parent has come, out of document order. A parent that has left
 *   the window is not found. Of several entries with the child's key, the
 *   first still in the window is the parent, as the whole-file parse takes
 *   the first.
 * - **Work is bounded across the stream**, not per chunk: macro expansion and
 *   inherited-field decoding spend one budget for the whole stream (growing
 *   with the input read, as the whole-file parse's scale with its input), and
 *   the parents re-read with each batch spend a budget of four times the
 *   input read; once it is spent, entries are read without them.
 * - **The input cap** (`options.maxInputLength`) bounds the text the stream
 *   holds at once (a chunk with an incomplete entry, the macros, the waiting
 *   children; the parents apart), not the stream: over it the stream fails
 *   with {@link InputTooLarge}, at once, for every format.
 * - **The record cap** (`options.maxRecords`) ends the stream with one
 *   `truncated` outcome, without reading the rest.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import * as Effect from "effect/Effect"
 * import * as Option from "effect/Option"
 * import * as Stream from "effect/Stream"
 * import { parseBibliographicStream } from "@thomasfosterau/effect-bib/Streaming"
 *
 * // The file arrives in pieces that split entries anywhere.
 * const chunks = Stream.fromIterable([
 *   '@string{ups = "Oxford Univ',
 *   'ersity Press"}\n@book{a, title = {First}, publisher = ups, isbn = {9780199695836}}\n@bo',
 *   "ok{b, title = {Second}, isbn = {9780062316097}}",
 * ])
 *
 * const outcomes = Effect.runSync(Stream.runCollect(parseBibliographicStream(chunks, "bibtex")))
 * assert.deepStrictEqual(outcomes.map((outcome) => outcome.outcome), ["parsed", "parsed"])
 * assert.strictEqual(outcomes[0].outcome === "parsed" ? outcomes[0].record.publisher : undefined, "Oxford University Press")
 * assert.deepStrictEqual(outcomes[1].position, Option.some({ offset: 108, line: 3, column: 1 }))
 * ```
 *
 * @since 0.1.0
 */
export const parseBibliographicStream = <E, R>(
  chunks: Stream.Stream<string, E, R>,
  format: ImportFormat,
  options: ParseOptions = {},
): Stream.Stream<ParseOutcome, E | InputTooLarge, R> => {
  const initial = (): State => ({
    buffered: { text: "", position: START, tried: 0 },
    emitted: 0,
    done: false,
    header: Option.none(),
    macros: initialMacros({ remaining: Math.max(MIN_MACRO_EXPANSION, inputCap(options)) }),
    parents: [],
    parentIndex: MutableHashMap.empty(),
    parentLength: 0,
    pending: [],
    decoded: { remaining: DECODED_SOURCE_FACTOR * inputCap(options) },
    seen: 0,
    contextSpent: 0,
  });
  return chunks.pipe(
    Stream.mapAccum(
      initial,
      (state, chunk: string) => [state, step(state, format, options, chunk, false)] as const,
      {
        onHalt: (state) => step(state, format, options, "", true),
      },
    ),
    Stream.mapEffect((result) => Effect.fromResult(result)),
  );
};
