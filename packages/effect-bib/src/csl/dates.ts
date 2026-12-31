/**
 * Dates: a record's date as its first and last day, and how a style or its
 * locale writes them.
 *
 * @module effect-bib/csl/dates
 * @since 0.9.0
 */

import { constant } from "effect/Function";
import * as Array from "effect/Array";
import * as Equal from "effect/Equal";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as String from "effect/String";
import type { CslDate } from "../Record.ts";
import type { CslDateNode } from "./ast.ts";
import { type CslDatePart, CslLocale, type CslLocale as Locale } from "./locale.ts";
import { genderOf, ordinal } from "./numbers.ts";
import { affixed, formatted, joined, type Out, type Output, text } from "./output.ts";
import { applyTextCase } from "./text-case.ts";

/**
 * One day, month, season or year; a season is a month from 13 to 16.
 *
 * @since 0.9.0
 */
export interface Day {
  readonly year: number;
  readonly month?: number;
  readonly day?: number;
}

/**
 * A date with a first day, and a last one if it is a range.
 *
 * @since 0.9.0
 */
export interface Span {
  readonly from: Day;
  readonly to: Option.Option<Day>;
}

const dayOf = (parts: readonly number[], season: Option.Option<number>): Option.Option<Day> =>
  Option.map(Array.head(parts), (year) => {
    const month = Option.orElse(
      Option.filter(
        Array.get(parts, 1),
        (value) => (value >= 1 && value <= 18) || (value >= 21 && value <= 24),
      ),
      () => Option.map(season, (value) => value + 12),
    );
    const day = Option.filter(Array.get(parts, 2), (value) => value >= 1 && value <= 31);
    return {
      year,
      ...Option.match(month, {
        onNone: constant({}),
        // 13 to 16 are seasons, 21 to 24 EDTF's; 17 and 18 end a range that starts in 15 or 16.
        onSome: (value) => ({ month: value > 20 ? value - 8 : value > 16 ? value - 4 : value }),
      }),
      ...Option.match(day, { onNone: constant({}), onSome: (value) => ({ day: value }) }),
    };
  });

const seasonOf = (date: CslDate): Option.Option<number> =>
  Option.filter(
    Option.map(Option.fromNullishOr(date.season), Number),
    (value) => Number.isInteger(value) && value >= 1 && value <= 4,
  );

/** The days of a raw ISO date or range. */
const rawDays = (raw: string): readonly Day[] =>
  Array.getSomes(
    Array.map(raw.split("/"), (part) =>
      Option.flatMap(
        Option.fromNullishOr(/^(-?\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?(?:T.*)?$/.exec(part.trim())),
        ([, ...parts]) =>
          dayOf(
            Array.map(
              Array.filter(parts, (each) => each !== undefined),
              Number,
            ),
            Option.none(),
          ),
      ),
    ),
  );

/**
 * A date's days, if it isn't only text.
 *
 * @since 0.9.0
 */
export const spanOf = (date: CslDate): Option.Option<Span> => {
  const season = seasonOf(date);
  const given = Array.getSomes(
    Array.map(date["date-parts"] ?? [], (parts) => dayOf(parts, season)),
  );
  const days = Array.isReadonlyArrayEmpty(given) ? rawDays(date.raw ?? "") : given;
  return Option.map(Array.head(days), (from) => ({
    from,
    // A range's open end is a year of 0.
    to: Option.filter(Array.get(days, 1), (to) => !Equal.equals(to, from)),
  }));
};

/** What a date is when it isn't one: its own words. */
const literalOf = (date: CslDate): string => date.literal ?? date.raw ?? "";

const pad = (value: number, length: number): string => `${value}`.padStart(length, "0");

type PartName = CslDatePart["name"];

/**
 * A date as text that sorts by time, by those of its parts in `names`.
 *
 * @since 0.9.0
 */
export const sortableDate = (
  date: CslDate,
  names: readonly PartName[] = ["year", "month", "day"],
): string => {
  const shown = (name: PartName, value: number, length: number) =>
    pad(Array.contains(names, name) ? value : 0, length);
  // Years before year 1 start with a 0, and count up to it.
  const day = ({ year, month = 0, day: ofMonth = 0 }: Day) =>
    `${year < 0 ? `0${shown("year", 100_000 + year, 6)}` : `1${shown("year", year, 6)}`}${shown("month", month, 2)}${shown("day", ofMonth, 2)}`;
  return Option.match(spanOf(date), {
    onNone: () => literalOf(date),
    onSome: ({ from, to }) =>
      `${day(from)}${Option.match(to, { onNone: constant(""), onSome: (last) => `/${day(last)}` })}`,
  });
};

const yearText = (year: number, form: string, locale: Locale): string => {
  const term = (names: readonly string[]) =>
    Option.getOrElse(
      Option.firstSomeOf(Array.map(names, (name) => CslLocale.term(locale, name))),
      constant(""),
    );
  if (year < 0) return `${-year}${term(["bc"])}`;
  if (form === "short" && year >= 1000) return pad(year % 100, 2);
  return year > 0 && year < 1000 ? `${year}${term(["ad"])}` : `${year}`;
};

const monthText = (month: number, form: string, locale: Locale): string => {
  if (month > 12) {
    return Option.getOrElse(CslLocale.term(locale, `season-${pad(month - 12, 2)}`), constant(""));
  }
  if (form === "numeric") return `${month}`;
  if (form === "numeric-leading-zeros") return pad(month, 2);
  return Option.getOrElse(
    CslLocale.term(locale, `month-${pad(month, 2)}`, { form: form === "short" ? "short" : "long" }),
    () => `${month}`,
  );
};

const partText = (part: CslDatePart, day: Day, locale: Locale): string => {
  if (part.name === "year") return yearText(day.year, part.form ?? "long", locale);
  if (part.name === "month") {
    return day.month === undefined ? "" : monthText(day.month, part.form ?? "long", locale);
  }
  if (day.day === undefined) return "";
  if (part.form === "numeric-leading-zeros") return pad(day.day, 2);
  if (part.form !== "ordinal" || (locale.limitDayOrdinals && day.day !== 1)) return `${day.day}`;
  const month = day.month === undefined ? "" : `month-${pad(day.month, 2)}`;
  return ordinal(day.day, genderOf(locale, month), locale);
};

/**
 * Marks where a year suffix goes, straight after the first year.
 *
 * @since 0.9.0
 */
export type YearSuffix = Option.Option<Output>;

const renderPart = (part: CslDatePart, day: Day, locale: Locale, suffix: YearSuffix): Output => {
  const plain = partText(part, day, locale);
  const value = part.stripPeriods === true ? plain.replaceAll(".", "") : plain;
  const cased =
    part.textCase === undefined
      ? text(value)
      : applyTextCase(text(value), part.textCase, locale.id.startsWith("en"));
  return formatted(part, [
    ...cased,
    ...(part.name === "year" ? Option.getOrElse(suffix, constant([])) : []),
  ]);
};

/** Only the prefix or only the suffix, as the two ends of a range need. */
const ends = (part: CslDatePart) => ({
  lead: part.prefix === undefined ? {} : { prefix: part.prefix },
  tail: part.suffix === undefined ? {} : { suffix: part.suffix },
});

const has = (part: CslDatePart, day: Day): boolean =>
  part.name === "year" || day[part.name] !== undefined;

const isAt = (day: Day, name: CslDatePart["name"]) => day[name];

/**
 * A range: the parts that differ, twice, with a dash between, and the parts
 * that don't once. The largest part that differs chooses the dash.
 */
const renderSpan = (
  parts: readonly CslDatePart[],
  { from, to }: { readonly from: Day; readonly to: Day },
  locale: Locale,
  delimiter: string,
  suffix: YearSuffix,
): Output => {
  const largest = Array.findFirst(
    ["year", "month", "day"] as const,
    (name) => isAt(from, name) !== isAt(to, name),
  );
  const order = ["year", "month", "day"] as const;
  const differs = (part: CslDatePart) =>
    Option.exists(largest, (name) => order.indexOf(part.name) >= order.indexOf(name));
  const shown = Array.filter(parts, (part) => has(part, from) || has(part, to));
  const first = Array.findFirstIndex(shown, differs);
  const last = Array.findLastIndex(shown, differs);
  if (Option.isNone(first) || Option.isNone(last)) {
    return renderDay(parts, from, locale, delimiter, suffix);
  }
  const dash = Option.getOrElse(
    Option.flatMap(
      Array.findFirst(shown, (part) => Option.contains(largest, part.name)),
      ({ rangeDelimiter }) => Option.fromNullishOr(rangeDelimiter),
    ),
    constant("–"),
  );
  const one = (
    part: CslDatePart,
    day: Day,
    omit: "none" | "prefix" | "suffix",
    year: YearSuffix,
  ) => {
    const { lead, tail } = ends(part);
    return affixed(
      omit === "prefix" ? tail : omit === "suffix" ? lead : { ...lead, ...tail },
      renderPart(part, day, locale, year),
    );
  };
  const middle = shown.slice(first.value, last.value + 1);
  const before = Array.map(shown.slice(0, first.value), (part) => one(part, from, "none", suffix));
  const starts = Array.map(middle, (part, index) =>
    one(part, from, index === middle.length - 1 ? "suffix" : "none", Option.none()),
  );
  const isOpen = to.year === 0;
  const finishes = isOpen
    ? []
    : Array.map(middle, (part, index) => one(part, to, index === 0 ? "prefix" : "none", suffix));
  const after = Array.map(shown.slice(last.value + 1), (part) => one(part, from, "none", suffix));
  const range = [...joined(starts, delimiter), ...text(dash), ...joined(finishes, delimiter)];
  return joined([...before, range, ...after], delimiter);
};

const renderDay = (
  parts: readonly CslDatePart[],
  day: Day,
  locale: Locale,
  delimiter: string,
  suffix: YearSuffix,
): Output =>
  joined(
    Array.map(parts, (part) => affixed(part, renderPart(part, day, locale, suffix))),
    delimiter,
  );

const SHOWN = {
  "year-month-day": ["year", "month", "day"],
  "year-month": ["year", "month"],
  year: ["year"],
} as const;

/** The parts of a date to write, and what goes between them. */
interface Parts {
  readonly parts: readonly CslDatePart[];
  readonly delimiter: string;
}

/** A date node's parts: the locale's for its form, adjusted by its own, or its own. */
const partsOf = (node: CslDateNode, locale: Locale): Parts => {
  if (node.form === undefined) return { parts: node.dateParts, delimiter: node.delimiter ?? "" };
  const format = Option.getOrElse(HashMap.get(locale.dateFormats, node.form), () => ({
    dateParts: node.dateParts,
    delimiter: "",
  }));
  const names: readonly string[] = SHOWN[node.show ?? "year-month-day"];
  return {
    delimiter: node.delimiter ?? format.delimiter ?? "",
    parts: Array.map(
      Array.filter(format.dateParts, (part) => Array.contains(names, part.name)),
      (part) =>
        Option.match(
          Array.findFirst(node.dateParts, ({ name }) => name === part.name),
          { onNone: () => part, onSome: (own) => ({ ...part, ...own }) },
        ),
    ),
  };
};

/**
 * The parts of a date that a node shows.
 *
 * @since 0.9.0
 */
export const shownParts = (node: CslDateNode, locale: Locale): readonly PartName[] =>
  Array.map(partsOf(node, locale).parts, ({ name }) => name);

/**
 * A date as a node writes it, without the node's own affixes and formatting.
 *
 * @since 0.9.0
 */
export const renderDate = (
  node: CslDateNode,
  date: CslDate,
  locale: Locale,
  suffix: YearSuffix,
): Output => {
  const { parts, delimiter } = partsOf(node, locale);
  return Option.match(spanOf(date), {
    onNone: (): Output => {
      const literal = literalOf(date);
      return String.isEmpty(literal)
        ? []
        : [...text(literal), ...Option.getOrElse(suffix, (): readonly Out[] => [])];
    },
    onSome: ({ from, to }) =>
      Option.match(to, {
        onNone: () => renderDay(parts, from, locale, delimiter, suffix),
        onSome: (last) => renderSpan(parts, { from, to: last }, locale, delimiter, suffix),
      }),
  });
};
