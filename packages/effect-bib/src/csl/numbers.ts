/**
 * Numbers, ordinals and page ranges.
 *
 * @module effect-bib/csl/numbers
 * @since 0.9.0
 */

import { constant } from "effect/Function";
import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import type { CslPageRangeFormat } from "./ast.ts";
import { CslLocale, type CslLocale as Locale } from "./locale.ts";

const NUMBER = globalThis.String.raw`\p{L}*\d+(?:[\p{L}\p{N}.:/]*[\p{L}\p{N}])?`;
const ROMAN = globalThis.String.raw`[ivxlcdmIVXLCDM]+`;
const SEPARATOR = globalThis.String.raw`\s*(?:[-–—,&]|\\-)+\s*`;
const NUMERIC = new RegExp(`^${NUMBER}(?:${SEPARATOR}${NUMBER})*$`, "u");
const BETWEEN = globalThis.String.raw`(?:\s*(?:[-–—,&]|and)\s*|\s+)`;
const SEVERAL = new RegExp(`(?:${NUMBER}|${ROMAN})${BETWEEN}(?:${NUMBER}|${ROMAN})`, "u");

/**
 * Whether a value is only numbers, as `2`, `2nd`, `D2` and `2-4, 7` are.
 *
 * @since 0.9.0
 */
export const isNumeric = (value: string): boolean => NUMERIC.test(value.trim());

/**
 * Whether a value counts more than one thing: a range or a list.
 *
 * @since 0.9.0
 */
export const isSeveral = (value: string): boolean =>
  SEVERAL.test(value.replaceAll(globalThis.String.raw`\-`, ""));

/**
 * A number with its ordinal suffix: `2nd`.
 *
 * @since 0.9.0
 */
export const ordinal = (value: number, gender: Option.Option<string>, locale: Locale): string => {
  const lastTwo = value % 100;
  const matches = (index: number): Option.Option<string> => {
    const name = `ordinal-${`${index}`.padStart(2, "0")}`;
    const found = Option.orElse(
      Option.flatMap(gender, (each) => HashMap.get(locale.terms, `${name}/${each}`)),
      () => HashMap.get(locale.terms, name),
    );
    return Option.flatMap(found, (term) => {
      const by = term.match ?? (index < 10 ? "last-digit" : "last-two-digits");
      const part = by === "whole-number" ? value : by === "last-two-digits" ? lastTwo : value % 10;
      return part === index ? Option.fromNullishOr(term.forms.long?.single) : Option.none();
    });
  };
  const suffix = Option.firstSomeOf([
    matches(lastTwo),
    matches(value % 10),
    Option.flatMap(gender, (each) => CslLocale.term(locale, `ordinal/${each}`)),
    CslLocale.term(locale, "ordinal"),
  ]);
  return `${value}${Option.getOrElse(suffix, constant(""))}`;
};

/**
 * The gender of what a number counts, which its ordinal takes.
 *
 * @since 0.9.0
 */
export const genderOf = (locale: Locale, noun: string): Option.Option<string> =>
  Option.flatMap(HashMap.get(locale.terms, noun), ({ gender }) => Option.fromNullishOr(gender));

/**
 * `second`, for the numbers up to ten; `11th` after them.
 *
 * @since 0.9.0
 */
export const longOrdinal = (
  value: number,
  gender: Option.Option<string>,
  locale: Locale,
): string => {
  const name = `long-ordinal-${`${value}`.padStart(2, "0")}`;
  return Option.getOrElse(
    Option.orElse(
      Option.flatMap(gender, (each) => CslLocale.term(locale, `${name}/${each}`)),
      () => CslLocale.term(locale, name),
    ),
    () => ordinal(value, gender, locale),
  );
};

const ROMAN_DIGITS = [
  [1000, "m"],
  [900, "cm"],
  [500, "d"],
  [400, "cd"],
  [100, "c"],
  [90, "xc"],
  [50, "l"],
  [40, "xl"],
  [10, "x"],
  [9, "ix"],
  [5, "v"],
  [4, "iv"],
  [1, "i"],
] as const;

/**
 * Roman numerals; a number they can't write, or that is too long, as it is.
 *
 * @since 0.9.0
 */
export const roman = (value: number): string =>
  value < 1 || value >= 4000
    ? `${value}`
    : Array.reduce(
        ROMAN_DIGITS,
        { left: value, written: "" },
        ({ left, written }, [size, digit]) => ({
          left: left % size,
          written: written + digit.repeat(Math.floor(left / size)),
        }),
      ).written;

/**
 * Each number of a numeric value through `format`, with its separators tidied.
 *
 * @since 0.9.0
 */
export const eachNumber = (value: string, format: (number: number) => string): string =>
  value
    .trim()
    .replace(/\s*([-–—]+)\s*/g, "$1")
    .replace(/\s*,\s*/g, ", ")
    .replace(/\s*&\s*/g, " & ")
    .replace(/(?<![\p{L}\p{N}])\d{1,15}(?![\p{L}\p{N}])/gu, (digits) => format(Number(digits)));

// ── Ranges ────────────────────────────────────────────────────────────────

/** The digits of `last` that a range from `first` needs, and at least `least` of them. */
const changedDigits = (first: string, last: string, least: number): string => {
  if (first.length !== last.length) return last;
  const same = Option.getOrElse(
    Array.findFirstIndex(last.split(""), (digit, index) => digit !== first.charAt(index)),
    constant(0),
  );
  return last.slice(Math.min(same, Math.max(0, last.length - least)));
};

const chicago = (first: string, last: string, isFifteenth: boolean): string => {
  const from = Number(first);
  if (first.length !== last.length || from < 100 || from % 100 === 0) return last;
  if (from % 100 < 10) return changedDigits(first, last, 1);
  const changed = changedDigits(first, last, 2);
  return isFifteenth && first.length === 4 && changed.length >= 3 ? last : changed;
};

/** The whole of a range's last page, whose first digits may be left out: `321-28`. */
const wholeLast = (first: string, last: string): string =>
  last.length < first.length ? first.slice(0, first.length - last.length) + last : last;

const RANGE = /(?<![\p{L}\p{N}\\])([\p{L}\p{N}]+)(\s*(?:--|[-–—])\s*)([\p{L}\p{N}]+)/gu;
const PAGE = /^(\p{L}*)(\d+)$/u;
const ROMAN_NUMERAL = /^[ivxlcdm]+$/i;

/** The last page of a range from `first`, with the digits the format keeps. */
const lastPage = (first: string, last: string, format: CslPageRangeFormat): string =>
  format === "expanded"
    ? last
    : format === "minimal"
      ? changedDigits(first, last, 1)
      : format === "minimal-two"
        ? changedDigits(first, last, 2)
        : chicago(first, last, format !== "chicago-16");

/**
 * Page ranges as the style wants them, joined by the locale's delimiter.
 *
 * @since 0.9.0
 */
export const pageRanges = (
  value: string,
  format: Option.Option<CslPageRangeFormat>,
  delimiter: string,
): string =>
  value
    .replace(RANGE, (whole, start: string, dash: string, end: string) => {
      const isHyphen = dash.trim() === "-";
      const from = PAGE.exec(start);
      const to = PAGE.exec(end);
      if (from === null || to === null) {
        // `Michaelson-Morley`, `3-B` and `123N110-N5` aren't ranges of pages.
        return isHyphen && !(ROMAN_NUMERAL.test(start) && ROMAN_NUMERAL.test(end))
          ? `${start}\\-${end}`
          : whole;
      }
      const [, prefix = "", first = ""] = from;
      const [, lastPrefix = "", given = ""] = to;
      if (prefix !== lastPrefix) return isHyphen ? `${start}\\-${end}` : whole;
      if (Option.isNone(format)) return whole;
      const last = wholeLast(first, given);
      if (Number(last) <= Number(first)) return whole;
      const isWhole = format.value === "expanded";
      return `${prefix}${first}-${isWhole ? prefix : ""}${lastPage(first, last, format.value)}`;
    })
    .replace(/(\\)?\s*(?:--|[-–—])\s*/g, (whole, escaped?: string) =>
      escaped === undefined ? delimiter : whole.replace("\\", ""),
    );
