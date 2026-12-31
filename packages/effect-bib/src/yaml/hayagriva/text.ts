/**
 * Hayagriva's scalar notations, read and written: formattable strings
 * (`{…}` protects case, `\` escapes), persons (`von Last, Jr, First`) and
 * dates (`~2011-11-08`). Internal.
 *
 * @module effect-bib/yaml/hayagriva/text
 * @since 0.6.0
 */

import * as Array from "effect/Array";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import type * as Schema from "effect/Schema";
import * as String from "effect/String";
import { readBibtexDate } from "../../bibtex/dates.ts";
import { type CslDate, type CslName, readCslName, sanitiseText } from "../../Record.ts";
import { parseCslMarkup } from "../../render/markup.ts";
import type { RichText } from "../../render/rich.ts";
import { toPlainText } from "../../render/rich.ts";
import { entry } from "../values.ts";

// ── Formattable strings ───────────────────────────────────────────────

/** The pieces of a formattable string: an escape, a brace, a `$`, a lone backslash, or text. */
const PIECE = /\\[\\{}$]|[{}$\\]|[^{}$\\]+/g;

/** The tags of CSL's case-protected span, or nothing when markup is off. */
const protection = (markup: boolean): readonly [string, string] =>
  markup ? ['<span class="nocase">', "</span>"] : ["", ""];

/** The text read so far, how deep in braces, and whether in `$…$`, where braces are Typst's. */
interface Reading {
  readonly text: string;
  readonly depth: number;
  readonly math: boolean;
}

/**
 * Reads a formattable string. With `markup`, a protected part is CSL's
 * `nocase` span, as BibTeX braces are under `bibtexMarkup`; without it, the
 * braces are dropped. Typst math keeps its dollars.
 *
 * @category internal
 * @since 0.6.0
 */
export function readFormatted(source: string, verbatim: boolean, markup: boolean): string {
  const [open, close] = protection(markup);
  // CSL markup has no escape: a protected `<` reads back as text.
  const literal = (text: string): string =>
    markup ? text.replaceAll("<", `${open}<${close}`) : text;
  if (verbatim) return `${open}${readFormatted(source, false, false)}${close}`;
  const start: Reading = { text: "", depth: 0, math: false };
  const end = Array.reduce(source.match(PIECE) ?? [], start, (state, piece): Reading => {
    const { text, depth, math } = state;
    if (piece === "$") return { text: `${text}$`, depth, math: !math };
    if (piece === "{" && !math)
      return { text: depth === 0 ? text + open : text, depth: depth + 1, math };
    if (piece === "}" && !math && depth > 0)
      return { text: depth === 1 ? text + close : text, depth: depth - 1, math };
    const plain = piece.length === 2 && piece.startsWith("\\") ? piece.slice(1) : piece;
    return { text: text + (depth > 0 ? plain : literal(plain)), depth, math };
  });
  return end.depth > 0 ? end.text + close : end.text;
}

/** Rich text as a formattable string: case protection as braces, other markup dropped. */
const writeRich = (rich: RichText): string =>
  Array.map(rich, (node) => {
    if (Predicate.isTagged(node, "Text")) return node.text.replace(/[\\{}$]/g, "\\$&");
    if (!Predicate.isTagged(node, "NoCase")) return writeRich(node.children);
    const inner = toPlainText(node.children).replace(/[\\{}$]/g, "\\$&");
    return `{${inner}}`;
  }).join("");

/**
 * Writes a text variable as a formattable string, or `None` when it holds no text.
 *
 * @category internal
 * @since 0.6.0
 */
export const writeFormatted = (value: string): Option.Option<string> =>
  sanitiseText(writeRich(parseCslMarkup(value)), Infinity);

// ── Persons ───────────────────────────────────────────────────────────

/** True for a word that opens in lower case: part of a name's prefix. */
const isLower = (word: string): boolean => /^\p{Ll}/u.test(word);

/** The prefix and family name of the text before the first comma. */
function splitPrefix(text: string): readonly [prefix: string, family: string] {
  const words = text.split(/\s+/).filter(String.isNonEmpty);
  const last = Array.findLastIndex(words.slice(0, -1), isLower);
  const at = Option.match(last, { onNone: () => 0, onSome: (index) => index + 1 });
  return [words.slice(0, at).join(" "), words.slice(at).join(" ")];
}

/**
 * Reads a person written as one string. Without a comma it is one whole
 * name (`UNICEF`), a CSL `literal`.
 *
 * @category internal
 * @since 0.6.0
 */
export function readPerson(source: string): Option.Option<CslName> {
  const [name = "", ...rest] = source.split(",");
  if (Array.isReadonlyArrayEmpty(rest)) return readCslName({ literal: source });
  const [prefix, family] = splitPrefix(name);
  return readCslName({
    family,
    given: rest.at(-1) ?? "",
    suffix: rest.slice(0, -1).join(","),
    "non-dropping-particle": prefix,
  });
}

/** `None` for a missing or blank name part. */
const part = (value: Option.Option<string>): Option.Option<string> =>
  Option.flatMap(value, (text) => sanitiseText(text));

/**
 * Writes a name as one string where that reads back as the same name, else as a mapping.
 *
 * @category internal
 * @since 0.6.0
 */
export function writePerson(name: CslName): Option.Option<Schema.Json> {
  const { orcid: _, ...plain } = name;
  const literal = part(Option.fromUndefinedOr(name.literal));
  const particle = part(
    Option.fromUndefinedOr(name["non-dropping-particle"] ?? name["dropping-particle"]),
  );
  const family = part(Option.fromUndefinedOr(name.family));
  const given = part(Option.fromUndefinedOr(name.given));
  const suffix = part(Option.fromUndefinedOr(name.suffix));
  const last = Array.getSomes([particle, family]).join(" ");
  const short = Option.getOrElse(literal, () =>
    Array.getSomes([Option.some(last), suffix, given]).join(", "),
  );
  const isNamed = Option.isSome(literal) || Option.isSome(family);
  if (isNamed && Option.exists(readPerson(short), (read) => Equal.equals(read, plain)))
    return Option.some(short);
  // `name` is required, so a person with a given name alone has it there.
  return Option.map(Option.firstSomeOf([literal, family, given]), (required) =>
    Record.fromEntries([
      ["name", required] as const,
      ...(Option.isSome(literal) || Option.isNone(family)
        ? []
        : [
            ...entry("given-name", given),
            ...entry("prefix", particle),
            ...entry("suffix", suffix),
          ]),
    ]),
  );
}

// ── Dates ─────────────────────────────────────────────────────────────

/**
 * Reads a date (`2011`, `2011-11`, `~2011-11-08`, `-0044`). Other text is the date's `literal`.
 *
 * @category internal
 * @since 0.6.0
 */
export function readDate(value: string | number): Option.Option<CslDate> {
  const text = Predicate.isNumber(value)
    ? `${value < 0 ? "-" : ""}${globalThis.String(Math.abs(value)).padStart(4, "0")}`
    : value.trim();
  // EDTF, which the BibTeX reader takes, marks an approximate date at its end.
  return readBibtexDate(text.startsWith("~") ? `${text.slice(1)}~` : text);
}

/** A number in `[1, max]`, as two digits. */
const twoDigits = (value: Option.Option<number>, max: number): Option.Option<string> =>
  Option.map(
    Option.filter(value, (count) => Number.isInteger(count) && count >= 1 && count <= max),
    (count) => globalThis.String(count).padStart(2, "0"),
  );

/** The days of a month, `year` counted as ISO 8601 does. */
function daysIn(year: number, month: number): number {
  const isLeap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  if (month === 2) return isLeap ? 29 : 28;
  return 31 - (((month - 1) % 7) % 2);
}

/**
 * Writes a date's start, or `None` when it has no year Hayagriva can hold
 * (four digits): it rejects the whole file for a date it cannot read.
 *
 * @category internal
 * @since 0.6.0
 */
export function writeDate(date: CslDate): Option.Option<string> {
  const parts = date["date-parts"]?.[0] ?? [];
  // CSL has no year 0; Hayagriva, as ISO 8601, writes 1 BC as `0000`.
  const year = Option.map(Array.get(parts, 0), (value) => (value < 0 ? value + 1 : value));
  return Option.map(
    Option.filter(year, (value) => Number.isInteger(value) && Math.abs(value) <= 9999),
    (value) => {
      const month = twoDigits(Array.get(parts, 1), 12);
      const day = Option.flatMap(month, (text) =>
        twoDigits(Array.get(parts, 2), daysIn(value, Number(text))),
      );
      const sign = value < 0 ? "-" : "";
      const digits = globalThis.String(Math.abs(value)).padStart(4, "0");
      const isCirca = date.circa !== undefined && date.circa !== false && date.circa !== 0;
      return `${isCirca ? "~" : ""}${sign}${Array.getSomes([Option.some(digits), month, day]).join("-")}`;
    },
  );
}
