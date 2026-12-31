/**
 * Splits what follows a cited key (`pp. 33-35 and passim`) into a locator, its
 * label and a suffix, shared by the Pandoc and LaTeX citation readers.
 *
 * @module effect-bib/citation/locator
 * @since 0.5.0
 */

import * as Compiler from "@thomasfosterau/effect-parse/Compiler";
import * as Parser from "@thomasfosterau/effect-parse/Parser";
import * as Token from "@thomasfosterau/effect-parse/Token";
import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as String from "effect/String";
import type * as Types from "effect/Types";
import { braced } from "../bibtex/scan.ts";
import type { Cite, CiteMode } from "../render/citations.ts";
import { enLocale } from "../render/locale.ts";
import { LocatorLabel } from "../render/types.ts";

/**
 * A letter, digit or `_`: what a citation key is made of, and what an `@`
 * must not follow.
 *
 * @since 0.5.0
 */
export const wordChar = Token.codePoints("letter or digit", (code) =>
  /[\p{L}\p{N}_]/u.test(globalThis.String.fromCodePoint(code)),
);

/** The unabbreviated English terms, which the locale's abbreviations do not include. */
const LONG_TERMS: readonly (readonly [string, LocatorLabel])[] = [
  ["appendix", "appendix"],
  ["appendices", "appendix"],
  ["article", "article-locator"],
  ["articles", "article-locator"],
  ["book", "book"],
  ["books", "book"],
  ["chapter", "chapter"],
  ["chapters", "chapter"],
  ["column", "column"],
  ["columns", "column"],
  ["equation", "equation"],
  ["equations", "equation"],
  ["figure", "figure"],
  ["figures", "figure"],
  ["folio", "folio"],
  ["folios", "folio"],
  ["issue", "issue"],
  ["issues", "issue"],
  ["number", "issue"],
  ["numbers", "issue"],
  ["line", "line"],
  ["lines", "line"],
  ["note", "note"],
  ["notes", "note"],
  ["opus", "opus"],
  ["opera", "opus"],
  ["page", "page"],
  ["pages", "page"],
  ["paragraph", "paragraph"],
  ["paragraphs", "paragraph"],
  ["¶", "paragraph"],
  ["¶¶", "paragraph"],
  ["part", "part"],
  ["parts", "part"],
  ["rule", "rule"],
  ["rules", "rule"],
  ["scene", "scene"],
  ["scenes", "scene"],
  ["section", "section"],
  ["sections", "section"],
  ["§", "section"],
  ["§§", "section"],
  ["sub verbo", "sub-verbo"],
  ["sub verbis", "sub-verbo"],
  ["table", "table"],
  ["tables", "table"],
  ["verse", "verse"],
  ["verses", "verse"],
  ["volume", "volume"],
  ["volumes", "volume"],
];

/** The locale's terms. `v.` is both a verse and a version there; the reversal lets the verse win. */
const LOCALE_TERMS = Array.flatMap(Array.reverse(LocatorLabel.literals), (label) =>
  Array.map(
    Array.filter(enLocale.locators?.[label] ?? [], String.isNonEmpty),
    (term) => [term, label] as const,
  ),
);

/** Every term, in lower case, to its label. */
const TERMS = HashMap.fromIterable<string, LocatorLabel>([...LOCALE_TERMS, ...LONG_TERMS]);

const space = Token.takeWhile(" \t\r\n\u00A0");

/** One word, which a digit also ends (`p.3`). */
const termWord = Token.takeTill([Token.range("0", "9"), " \t\r\n\u00A0,;()[]{}"], { min: 1 });

/** A term at the start of the text: two words (`sub verbo`) or one. */
const term = Parser.terminated(
  Parser.alt(
    Parser.filterMap(Parser.seq(termWord, space, termWord), ([first, , second]) =>
      HashMap.get(TERMS, `${first} ${second}`.toLowerCase()),
    ),
    Parser.filterMap(termWord, (text) => HashMap.get(TERMS, text.toLowerCase())),
  ),
  space,
);

/** One bracketed part of a locator: the `(xv)` of `34(xv)`. */
const group = Parser.alt(
  Parser.seq(Token.literal("("), Token.takeTill("()[]{},; \t\r\n", { min: 1 }), Token.literal(")")),
  Parser.seq(Token.literal("["), Token.takeTill("()[]{},; \t\r\n", { min: 1 }), Token.literal("]")),
);

/** Punctuation inside a locator (`1.2`, `33-35`, `2:14`), so not at its end. */
const inner = Parser.seq(
  Token.takeWhile(".:/'’-–—", { min: 1 }),
  Parser.peek(Parser.alt(Token.oneOf(wordChar), Token.oneOf("(["))),
);

/** One number-like word: `33`, `33-35`, `A12`, `34(1)`, `xvii`. */
const unit = Parser.taken(
  Parser.repeat(Parser.alt(Token.takeWhile(wordChar, { min: 1 }), group, inner), { min: 1 }),
);

const hasDigit = (text: string): boolean => /\p{Nd}/u.test(text);

const ROMAN = /^m{0,4}(?:cm|cd|d?c{0,3})(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/i;

/** True for a word with a digit, or one made only of roman numerals. */
const isNumberLike = (text: string): boolean =>
  hasDigit(text) ||
  Array.every(Array.filter(text.split(/[^\p{L}]+/u), String.isNonEmpty), (word) =>
    ROMAN.test(word),
  );

const digits = Parser.filter(unit, hasDigit);

/**
 * A run of numbers (`33, 35-37 & 40`). Roman numerals count only after a
 * term, and only where a comma or dash leads to them, so `p. 3 I think` ends
 * at the 3.
 */
const numbers = (listed: Parser.Parser<string>): Parser.Parser<string> =>
  Parser.taken(
    Parser.seq(
      listed,
      Parser.repeat(
        Parser.alt(
          Parser.seq(space, Token.oneOf(",&-–—"), space, listed),
          Parser.seq(Token.takeWhile(" \t\r\n\u00A0", { min: 1 }), digits),
        ),
      ),
    ),
  );

const labelled = Parser.map(
  Parser.seq(term, numbers(Parser.filter(unit, isNumberLike))),
  ([label, locator]) => ({ label, locator }),
);

const unlabelled = Parser.map(numbers(digits), (locator) => ({ label: "page" as const, locator }));

/** The locator that starts the text, if one does. */
const leading = Compiler.closure(Parser.alt(labelled, unlabelled));

/** The term that starts a locator written in braces. */
const forcedTerm = Compiler.closure(term);

const forcedGroup = Compiler.closure(Parser.taken(braced));

/**
 * The locator, label and suffix of a cite; each absent when there is none.
 *
 * @since 0.5.0
 */
export type Pinpoint = Pick<Cite, "locator" | "label" | "suffix">;

const withSuffix = (pinpoint: Pinpoint, rest: string): Pinpoint =>
  String.isEmpty(rest.trim()) ? pinpoint : { ...pinpoint, suffix: rest.trim() };

/** Reads the text inside `{…}` as a locator whatever it says; empty braces hold none. */
const forced = (text: string): Pinpoint => {
  if (String.isEmpty(text)) return {};
  const found = Parser.parsePeek(forcedTerm, text);
  return Result.isSuccess(found) && String.isNonEmpty(found.success[0])
    ? { label: found.success[1], locator: found.success[0] }
    : { label: "page", locator: text };
};

/** Splits off a locator written in braces, which starts the text. */
const splitForced = (text: string): Option.Option<Pinpoint> =>
  Option.map(Result.getSuccess(Parser.parsePeek(forcedGroup, text)), ([rest, held]) =>
    withSuffix(forced(held.slice(1, -1).trim()), rest),
  );

/**
 * A cite with only the members it has.
 *
 * @since 0.5.0
 */
export function citeWith(id: string, mode: CiteMode, prefix: string, pinpoint: Pinpoint): Cite {
  const cite: Types.Mutable<Cite> = { id, ...pinpoint };
  if (mode !== "normal") cite.mode = mode;
  if (String.isNonEmpty(prefix.trim())) cite.prefix = prefix.trim();
  return cite;
}

/**
 * Splits the text after a key. A locator is a term and its number, or a
 * number alone (a page); `{…}` marks one outright, and `{}` rules one out.
 * Text that opens with neither is all suffix.
 *
 * @since 0.5.0
 */
export function splitLocator(source: string): Pinpoint {
  const text = source.trim();
  if (String.isEmpty(text)) return {};
  const body = text.replace(/^,\s*/, "");
  return Option.getOrElse(splitForced(body), () => {
    const found = Parser.parsePeek(leading, body);
    if (Result.isFailure(found)) return withSuffix({}, text);
    const [rest, { label, locator }] = found.success;
    // The period of `33f.` and `33ff.` belongs to the locator.
    return /\dff?$/.test(locator) && rest.startsWith(".")
      ? withSuffix({ label, locator: `${locator}.` }, rest.slice(1))
      : withSuffix({ label, locator }, rest);
  });
}
