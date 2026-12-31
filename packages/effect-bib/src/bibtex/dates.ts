/**
 * BibTeX and BibLaTeX dates as CSL dates: BibLaTeX's ISO 8601 / EDTF
 * `date` fields (`2015-03-14`, ranges `2001/2004`, open ranges `2001/..` and
 * `../2001`, seasons `2015-21`, approximate `2015~`, era years `-0379`,
 * unspecified digits `19XX` / `1999-XX` read as approximate, a time of day
 * dropped), and BibTeX's `year` / `month` / `day` triple. A value that does not parse is kept as the date's `literal`.
 *
 * @copyright Thomas Foster
 * @module effect-bib/bibtex/dates
 * @since 0.1.0
 */

import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as String from "effect/String";
import type * as Types from "effect/Types";
import { type CslDate, sanitiseText, sanitiseYear } from "../Record.ts";

/**
 * One EDTF / ISO 8601 date: a year of up to four digits, negative for an era
 * year, or with trailing unspecified digits (`199X`, `19XX`); an optional
 * month (`XX` unspecified, or a season 21–24) and day (`XX` unspecified); a
 * time of day, which is dropped; and a qualifier.
 */
const EDTF_DATE =
  /^(-?)(\d{1,4}|\d{3}X|\d{2}XX)(?:-(\d{2}|XX)(?:-(\d{2}|XX)(T\d{2}(?::\d{2}(?::\d{2}(?:\.\d+)?)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)?)?)?)?([?~%]?)$/;

/** A date's parts and whether it was qualified as approximate or uncertain. */
interface DatePoint {
  readonly parts: readonly number[];
  readonly season: Option.Option<number>;
  readonly circa: boolean;
}

/**
 * A year as CSL stores it. ISO 8601 and EDTF number years astronomically
 * (`0000` is 1 BC, `-0379` is 380 BC), while CSL has no year 0 and a
 * negative year counts back from 1 BC, so an astronomical year `y <= 0` is
 * `y - 1` in CSL (`-0379` → `-380`, as Pandoc reads it). A positive year is
 * held to the publication-year range; unspecified digits (`19XX`) read as
 * zeros, and an era year cannot have them.
 */
function cslYear(sign: string, digits: string): Option.Option<number> {
  if (sign === "-" || /^0+$/.test(digits))
    return digits.includes("X") ? Option.none() : Option.some(-Number(digits) - 1);
  return sanitiseYear(Number(digits.replaceAll("X", "0")));
}

/** A day of a month (`XX` unspecified, `""` absent), refining `parts`; `None` when out of range. */
function withDay(
  parts: readonly number[],
  rawDay: string,
  qualifier: string,
  unspecified: boolean,
): Option.Option<DatePoint> {
  if (rawDay === "" || rawDay === "XX")
    return Option.some(point(parts, qualifier, unspecified || rawDay === "XX"));
  const day = Number(rawDay);
  return day >= 1 && day <= 31
    ? Option.some(point([...parts, day], qualifier, unspecified))
    : Option.none();
}

/** A month (`XX` unspecified, a season 21–24, `""` absent) and day after `year`; `None` when out of range. */
function withMonth(
  year: number,
  rawMonth: string,
  rawDay: string,
  qualifier: string,
  unspecified: boolean,
): Option.Option<DatePoint> {
  if (rawMonth === "" || rawMonth === "XX")
    return Option.some(point([year], qualifier, unspecified || rawMonth === "XX"));
  const month = Number(rawMonth);
  if (month >= 21 && month <= 24 && rawDay === "")
    return Option.some({
      ...point([year], qualifier, unspecified),
      season: Option.some(month - 20),
    });
  return month >= 1 && month <= 12
    ? withDay([year, month], rawDay, qualifier, unspecified)
    : Option.none();
}

/** Reads one EDTF date point, or `None` when its year, month or day is out of range. */
function readPoint(text: string): Option.Option<DatePoint> {
  return Option.flatMap(String.match(EDTF_DATE)(text.trim()), (match) => {
    const [, sign = "", rawYear = "", rawMonth = "", rawDay = "", , qualifier = ""] = match;
    return Option.flatMap(cslYear(sign, rawYear), (year) =>
      withMonth(year, rawMonth, rawDay, qualifier, rawYear.includes("X")),
    );
  });
}

/** A date point without a season; approximate when qualified or when digits were unspecified. */
const point = (parts: readonly number[], qualifier: string, unspecified: boolean): DatePoint => ({
  parts,
  season: Option.none(),
  circa: unspecified || String.isNonEmpty(qualifier),
});

/** True for the open side of an EDTF range (`2001/`, `2001/..`, `/2001`, `../2001`). */
const isOpenEnd = (text: string): boolean => text.trim() === "" || text.trim() === "..";

/** Builds a CSL date from a start point and an optional end point. */
function toCslDate(
  start: DatePoint,
  end: Option.Option<DatePoint>,
  raw: Option.Option<string>,
): CslDate {
  const date: Types.Mutable<CslDate> = {
    "date-parts": Option.match(end, {
      onNone: () => [[...start.parts]],
      onSome: (last) => [[...start.parts], [...last.parts]],
    }),
  };
  if (Option.isSome(start.season) && Option.isNone(end)) date.season = start.season.value;
  if (start.circa || Option.exists(end, (last) => last.circa)) date.circa = true;
  if (Option.isSome(raw)) date.raw = raw.value;
  return date;
}

/**
 * Parses an EDTF / ISO 8601 date or range into a CSL date with full
 * `date-parts`. An open range keeps its start in `date-parts` and the
 * original text in `raw`. `None` when the text is not such a date.
 */
function parseEdtf(text: string): Option.Option<CslDate> {
  const sides = text.split("/");
  if (sides.length > 2) return Option.none();
  const [first = "", second = ""] = sides;
  if (sides.length === 2 && isOpenEnd(first)) {
    // An open start: CSL's open side is a `0` part (as Pandoc writes it); the text is kept in `raw`.
    return Option.map(readPoint(second), (end) =>
      toCslDate(
        { parts: [0], season: Option.none(), circa: false },
        Option.some(end),
        Option.some(text.trim()),
      ),
    );
  }
  const start = readPoint(first);
  if (Option.isNone(start)) return Option.none();
  if (sides.length === 1) return Option.some(toCslDate(start.value, Option.none(), Option.none()));
  if (isOpenEnd(second))
    return Option.some(toCslDate(start.value, Option.none(), Option.some(text.trim())));
  return Option.map(readPoint(second), (end) =>
    toCslDate(start.value, Option.some(end), Option.none()),
  );
}

/**
 * Reads a BibLaTeX date field: an EDTF date or range, else the sanitised text
 * as the date's `literal` (`forthcoming`, `in press`). `None` for an empty
 * value.
 *
 * @since 0.1.0
 */
export function readBibtexDate(text: string): Option.Option<CslDate> {
  const clean = sanitiseText(text);
  if (Option.isNone(clean)) return Option.none();
  return Option.orElse(parseEdtf(clean.value), () => Option.some({ literal: clean.value }));
}

/** English month names and abbreviations (lower-cased, without a period) → month number. */
const MONTHS = HashMap.fromIterable<string, number>(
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
    (name, index) => [
      [name, index + 1],
      [name.slice(0, 3), index + 1],
    ],
  ),
);

/**
 * Reads a BibTeX `month` value (a number, an English name or its
 * abbreviation, as the `jan` … `dec` macros expand to) as a month number.
 *
 * @since 0.1.0
 */
export function readMonth(text: string): Option.Option<number> {
  const clean = text.trim().toLowerCase().replace(/\.$/, "");
  const numeric = Number(clean);
  if (Number.isInteger(numeric) && String.isNonEmpty(clean)) {
    return numeric >= 1 && numeric <= 12 ? Option.some(numeric) : Option.none();
  }
  return HashMap.get(MONTHS, clean);
}

/**
 * Reads a BibTeX `day` value as a day number (1–31).
 *
 * @since 0.1.0
 */
export function readDay(text: string): Option.Option<number> {
  const day = Number(text.trim());
  return Number.isInteger(day) && day >= 1 && day <= 31 ? Option.some(day) : Option.none();
}

/**
 * Builds a date from BibTeX's `year`, `month` and `day`: the year is read
 * like a BibLaTeX date (so `2001/2004` is a range and `in press` a literal),
 * and a month and day refine a single plain year.
 *
 * @since 0.1.0
 */
export function dateFromParts(
  year: string,
  month: Option.Option<number>,
  day: Option.Option<number>,
): Option.Option<CslDate> {
  return Option.map(readBibtexDate(year), (date) => {
    const parts = date["date-parts"];
    const firstParts = parts?.[0];
    const firstYear = firstParts?.[0];
    if (
      parts === undefined ||
      parts.length !== 1 ||
      firstParts === undefined ||
      firstParts.length !== 1 ||
      firstYear === undefined
    )
      return date;
    if (Option.isNone(month)) return date;
    const refined = Option.isSome(day)
      ? [firstYear, month.value, day.value]
      : [firstYear, month.value];
    return { ...date, "date-parts": [refined] };
  });
}
