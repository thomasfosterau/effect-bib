/**
 * The RIS reader: records run from a `TY  - ` line to their `ER  - `
 * terminator, each line a two-character tag and a value. The record scanner
 * is private to the format; the tagged-record accessors come from
 * `./tagged.ts`.
 *
 * @copyright Thomas Foster
 * @module effect-bib/read/ris
 * @since 0.3.1
 */

import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type * as Types from "effect/Types";
import { decodeIsbn, decodeIssn } from "../Identifiers.ts";
import { LINE_BREAK } from "../lines.ts";
import {
  type BiblioRecord,
  type CslDate,
  type CslItemType,
  type CslName,
  parsePersonName,
  readCslName,
  sanitiseText,
  sanitiseYear,
} from "../Record.ts";
import {
  at,
  capped,
  endOutcomes,
  locator,
  type ParseOptions,
  type ParseOutcome,
  type Settings,
  settings,
  toOutcome,
  withinInputCap,
} from "./shared.ts";
import { type TaggedRecord, addTagged, taggedFirst, taggedValues } from "./tagged.ts";

/** Any one line break, kept by the split as its own element. */
const BREAK = new RegExp(`(${LINE_BREAK})`);

/** An RIS tag line: a two-character tag, two spaces, a dash and the value; a file's byte order mark may come first. */
const RIS_LINE = /^\uFEFF?([A-Z][A-Z0-9])\s{2}-\s?([^\r\n]*)$/;

/**
 * Splits an RIS document into per-record tag multimaps. An RIS record runs
 * from a `TY  - <type>` line to its `ER  - ` terminator; each line is a
 * two-character tag, two spaces, a dash, and a value. Non-tag lines (and
 * tags before the first `TY`) are ignored, and a record missing its `ER`
 * is still flushed on the next `TY` or at end of input — fail-soft.
 */
// reason: an irreducible single-pass record scanner; the TY/ER/other-tag
// branches are the RIS record grammar and share the running record buffer.
// fallow-ignore-next-line complexity
function splitRisRecords(content: string, maxRecords: number): RisRecord[] {
  const records: RisRecord[] = [];
  /** Appends a finished record; `false` once one past the record cap is reached. */
  const push = (record: RisRecord): boolean => {
    records.push(record);
    return records.length <= maxRecords;
  };
  const initial: RisScan = { current: Option.none(), done: false, offset: 0 };
  const lines = content.split(BREAK);
  const trailing = Array.reduce(lines, initial, (state, line, index): RisScan => {
    const next = state.offset + line.length;
    // The split keeps each line break as its own element, at the odd indices.
    if (state.done || index % 2 === 1) return { ...state, offset: next };
    const match = RIS_LINE.exec(line);
    if (match === null) return { ...state, offset: next };
    const tag = match[1] ?? "";
    const value = (match[2] ?? "").trim();
    if (tag === "TY") {
      if (Option.isSome(state.current) && !push(state.current.value)) {
        return { current: Option.none(), done: true, offset: next };
      }
      const started: RisRecord = { tags: MutableHashMap.empty(), offset: state.offset };
      addRisTag(started, tag, value);
      return { current: Option.some(started), done: false, offset: next };
    }
    if (tag === "ER") {
      if (Option.isNone(state.current)) return { ...state, offset: next };
      return { current: Option.none(), done: !push(state.current.value), offset: next };
    }
    if (Option.isSome(state.current)) addRisTag(state.current.value, tag, value);
    return { ...state, offset: next };
  });
  if (Option.isSome(trailing.current) && records.length <= maxRecords) {
    records.push(trailing.current.value);
  }
  return records;
}

/** The RIS scanner's running state: the record being read, whether the record cap was hit, and the offset of the next line. */
interface RisScan {
  readonly current: Option.Option<RisRecord>;
  readonly done: boolean;
  readonly offset: number;
}

/** One RIS record: each two-character tag mapped to its values, in order, and the offset of its `TY` line. */
type RisRecord = TaggedRecord;

/** Appends a tag value to an RIS record's multimap. */
function addRisTag(record: RisRecord, tag: string, value: string): void {
  addTagged(record, tag, value);
}

/** The first value of an RIS tag, or `None`. */
function risFirst(record: RisRecord, tag: string): Option.Option<string> {
  return taggedFirst(record, tag);
}

/** All values across a set of RIS tags, in order. */
function risAll(record: RisRecord, tags: readonly string[]): string[] {
  return Array.flatMap(tags, (tag) => risValues(record, tag));
}

/** All values recorded for one RIS tag, in order. */
function risValues(record: RisRecord, tag: string): readonly string[] {
  return taggedValues(record, tag);
}

/** RIS `TY` → CSL item type; unlisted types fall back to `document`. */
const RIS_TYPES = HashMap.fromIterable<string, CslItemType>([
  ["BOOK", "book"],
  ["EBOOK", "book"],
  ["JOUR", "article-journal"],
  ["MGZN", "article-magazine"],
  ["NEWS", "article-newspaper"],
  ["CHAP", "chapter"],
  ["CONF", "paper-conference"],
  ["CPAPER", "paper-conference"],
  ["THES", "thesis"],
  ["RPRT", "report"],
  ["ELEC", "webpage"],
  ["WEB", "webpage"],
  ["DATA", "dataset"],
  ["ENCYC", "entry-encyclopedia"],
  ["DICT", "entry-dictionary"],
  ["COMP", "software"],
  ["PAT", "patent"],
  ["MANSCPT", "manuscript"],
  ["MAP", "map"],
  ["MPCT", "motion_picture"],
  ["SOUND", "song"],
  ["STAND", "standard"],
  ["CASE", "legal_case"],
  ["STAT", "legislation"],
  ["BILL", "bill"],
  ["HEAR", "hearing"],
  ["ART", "graphic"],
  ["PAMP", "pamphlet"],
  ["PCOMM", "personal_communication"],
  ["BLOG", "post-weblog"],
]);

/** Maps an RIS `TY` type to a CSL item type, defaulting to `document`. */
function risType(ty: Option.Option<string>): CslItemType {
  return Option.getOrElse(
    Option.flatMap(ty, (type) => HashMap.get(RIS_TYPES, type)),
    (): CslItemType => "document",
  );
}

/**
 * Extracts a year from an RIS date value (`2015`, `2015/01/01/`, `-0043/03/15/`, …).
 * An astronomical year (`0000` is 1 BC, `-0043` is 44 BC) is converted to the
 * CSL year (CSL has no year 0, so astronomical `y <= 0` is `y - 1` in CSL).
 * Returns the CSL year as a number.
 */
function risYear(value: Option.Option<string>): Option.Option<number> {
  if (Option.isNone(value)) return Option.none();
  const match = value.value.match(/^(-?)(\d{4})/);
  if (match === null) return Option.none();
  const [, sign, digits] = match;
  const astronomical = Number(digits);
  if (sign === "-" || astronomical === 0) return Option.some(-astronomical - 1);
  return sanitiseYear(astronomical);
}

/** A full RIS `DA` date, or the literal text when it is not a structured date. */
function risDate(raw: string, maxLength: number): Option.Option<CslDate> {
  const clean = sanitiseText(raw, maxLength);
  if (Option.isNone(clean)) return Option.none();
  const parts = clean.value.split("/");
  const rawYear = parts[0] ?? "";
  if (!/^-?\d{4}$/.test(rawYear) || parts.length > 4 || (parts[3] ?? "") !== "") {
    return Option.some({ literal: clean.value });
  }
  const year = risYear(Option.some(rawYear));
  if (Option.isNone(year)) return Option.some({ literal: clean.value });
  const rawMonth = parts[1] ?? "";
  const rawDay = parts[2] ?? "";
  const month = rawMonth === "" ? Option.none<number>() : Option.some(Number(rawMonth));
  const day = rawDay === "" ? Option.none<number>() : Option.some(Number(rawDay));
  if (
    Option.exists(month, (value) => !Number.isInteger(value) || value < 1 || value > 12) ||
    Option.exists(day, (value) => !Number.isInteger(value) || value < 1 || value > 31) ||
    (Option.isSome(day) && Option.isNone(month))
  ) {
    return Option.some({ literal: clean.value });
  }
  return Option.some({
    "date-parts": [[year.value, ...Array.getSomes([month, day])]],
  });
}

/** Builds a CSL `page` range from RIS `SP` / `EP` tags. */
function risPages(sp: Option.Option<string>, ep: Option.Option<string>): Option.Option<string> {
  if (Option.isNone(sp)) return ep;
  return Option.isNone(ep) ? sp : Option.some(`${sp.value}-${ep.value}`);
}

/** The first RIS `SN` values that hold a valid ISBN and ISSN. */
interface RisSerials {
  readonly isbn: Option.Option<string>;
  readonly issn: Option.Option<string>;
}

/** Picks the first RIS `SN` value that is a valid ISBN / ISSN respectively. */
function risSerials(record: RisRecord): RisSerials {
  const values = risValues(record, "SN");
  return {
    isbn: Array.findFirst(values, (value) => Option.isSome(decodeIsbn(value))),
    issn: Array.findFirst(values, (value) => Option.isSome(decodeIssn(value))),
  };
}

/**
 * Structures RIS names: `Last, First, Suffix` (the suffix is the text after
 * a second comma), else as a display-form name; bounded and empties dropped.
 *
 * @category internal
 * @since 0.3.0
 */
export function risNames(raw: readonly string[], maxAuthors: number): CslName[] {
  return Array.filterMap(raw, (value): Result.Result<CslName, void> => {
    const parts = value.split(",");
    return Result.fromOption(
      parts.length >= 3
        ? readCslName({
            family: parts[0] ?? "",
            given: parts[1] ?? "",
            suffix: parts.slice(2).join(","),
          })
        : parsePersonName(value),
      () => undefined,
    );
  }).slice(0, maxAuthors);
}

/** The CSL fields beyond the shared RIS field bag. */
function risAdditions(record: RisRecord, config: Settings): Partial<BiblioRecord> {
  const additions: Types.Mutable<Partial<BiblioRecord>> = {};
  const clean = (value: Option.Option<string>): Option.Option<string> =>
    Option.flatMap(value, (text) => sanitiseText(text, config.maxFieldLength));
  const assign = <K extends keyof BiblioRecord>(
    key: K,
    value: Option.Option<NonNullable<BiblioRecord[K]>>,
  ): void => {
    if (Option.isSome(value)) Object.assign(additions, { [key]: value.value });
  };
  const names = (tag: string): Option.Option<readonly CslName[]> => {
    const value = risNames(risValues(record, tag), config.maxAuthors);
    return Array.isReadonlyArrayNonEmpty(value) ? Option.some(value) : Option.none();
  };
  const keywords = Array.getSomes(
    Array.map(risValues(record, "KW"), (value) => clean(Option.some(value))),
  );
  assign("title-short", clean(risFirst(record, "ST")));
  assign("translator", names("A4"));
  assign("container-title-short", clean(risFirst(record, "J2")));
  assign("collection-title", clean(risFirst(record, "T3")));
  assign(
    "issued",
    Option.flatMap(risFirst(record, "DA"), (value) => risDate(value, config.maxFieldLength)),
  );
  assign("edition", clean(risFirst(record, "ET")));
  assign("publisher-place", clean(risFirst(record, "CY")));
  assign("URL", clean(risFirst(record, "UR")));
  assign("language", clean(risFirst(record, "LA")));
  assign("genre", clean(risFirst(record, "M3")));
  assign(
    "keyword",
    Array.isReadonlyArrayNonEmpty(keywords) ? Option.some(keywords.join(", ")) : Option.none(),
  );
  assign("abstract", clean(risFirst(record, "AB")));
  assign("note", clean(risFirst(record, "N1")));
  return additions;
}

/** Maps one RIS record multimap to a {@link ParseOutcome}. */
function risRecordOutcome(record: RisRecord, config: Settings): ParseOutcome {
  const serials = risSerials(record);
  const key = risFirst(record, "ID");
  const outcome = toOutcome(
    {
      type: Option.some(risType(risFirst(record, "TY"))),
      title: Option.firstSomeOf([
        risFirst(record, "TI"),
        risFirst(record, "T1"),
        risFirst(record, "BT"),
      ]),
      subtitle: Option.none(),
      year: risYear(
        Option.firstSomeOf([
          risFirst(record, "PY"),
          risFirst(record, "Y1"),
          risFirst(record, "DA"),
        ]),
      ),
      publisher: risFirst(record, "PB"),
      containerTitle: Option.firstSomeOf([
        risFirst(record, "JO"),
        risFirst(record, "JF"),
        risFirst(record, "T2"),
      ]),
      volume: risFirst(record, "VL"),
      issue: risFirst(record, "IS"),
      page: risPages(risFirst(record, "SP"), risFirst(record, "EP")),
      isbn: serials.isbn,
      issn: serials.issn,
      doi: Option.firstSomeOf([risFirst(record, "DO"), risFirst(record, "DOI")]),
      pmid: Option.none(),
      pmcid: Option.none(),
      arxiv: Option.none(),
      id: key,
      citationKey: key,
      names: risNames(risAll(record, ["AU", "A1"]), config.maxAuthors),
      editors: risNames(risAll(record, ["ED", "A2"]), config.maxAuthors),
    },
    "ris",
    config,
  );
  if (outcome.outcome !== "parsed") return outcome;
  return {
    ...outcome,
    record: { ...outcome.record, ...risAdditions(record, config) },
  };
}

/**
 * Parses an RIS document into per-entry {@link ParseOutcome}s. A record's
 * `ID` tag is its `id` and `citation-key`; each outcome carries the position
 * of its `TY` line.
 *
 * @since 0.1.0
 */
export function parseRis(content: string, options: ParseOptions = {}): ParseOutcome[] {
  return withinInputCap(content, settings(options), (input, config) => {
    const position = locator(input);
    const [records, truncated] = capped(splitRisRecords(input, config.maxRecords), config);
    return endOutcomes(
      Array.map(records, (record) => at(risRecordOutcome(record, config), position(record.offset))),
      truncated,
    );
  });
}
