/**
 * CSL's `text-case`, over a whole output: a title's markup doesn't start a
 * new sentence, and text a record marks `nocase` keeps its case.
 *
 * @module effect-bib/csl/text-case
 * @since 0.9.0
 */

import * as Array from "effect/Array";
import * as HashSet from "effect/HashSet";
import * as Match from "effect/Match";
import * as MutableRef from "effect/MutableRef";
import { type Output, plainText } from "./output.ts";
import type { CslTextCase } from "./shared.ts";

/** Words a title leaves in lower case, except first, last and after a colon. */
const STOP_WORDS = HashSet.fromIterable(
  "a an and as at but by down for from in into nor of on onto or over so the till to up via with yet about above across afore after against along alongside amid amidst among amongst anenst apropos apud around aside astride athwart atop barring before behind below beneath beside besides between beyond circa despite during except forenenst given inside lest like modulo near next notwithstanding off out per plus pro qua sans since than through throughout thru thruout toward towards under underneath until unto upon versus vs. v. vis-à-vis within without according ago ahead apart de von van".split(
    " ",
  ),
);

const upperFirst = (word: string): string =>
  word.replace(/\p{L}/u, (letter) => letter.toUpperCase());

/** A run of text's words and what is between them, and where each is in the whole. */
type Change = (word: string, at: number, whole: string) => string;

/** Changes each word outside `nocase`, told where it is in the whole text. */
const eachWord = (output: Output, change: Change): Output => {
  const whole = plainText(output);
  const offset = MutableRef.make(0);
  const walk = (nodes: Output, keep: boolean): Output =>
    Array.map(nodes, (node) => {
      if (node.kind !== "text") {
        // Raised and lowered text and small capitals keep their case too.
        const kept =
          node.kind === "markup" &&
          (node.tag === "NoCase" ||
            node.tag === "SmallCaps" ||
            node.tag === "Superscript" ||
            node.tag === "Subscript");
        return { ...node, children: walk(node.children, keep || kept) };
      }
      const start = MutableRef.get(offset);
      MutableRef.set(offset, start + node.text.length);
      return keep
        ? node
        : {
            kind: "text",
            text: node.text.replace(/[^\s\-–—/]+/gu, (word, at: number) =>
              change(word, start + at, whole),
            ),
          };
    });
  return walk(output, false);
};

const hasLower = (value: string): boolean => /\p{Ll}/u.test(value);

/** Whether a word is the first of the text, or the rest of one that markup split. */
const startsText = (whole: string, at: number): boolean =>
  !/[\p{L}\p{N}]/u.test(whole.slice(0, at));
const continuesWord = (whole: string, at: number): boolean =>
  at > 0 && /[\p{L}\p{N}’']/u.test(whole.charAt(at - 1));

/** Whether title case leaves a word in lower case, for what it is and where. */
const isMinor = (bare: string, before: string, after: string): boolean => {
  const isAfterHyphen = /[-–—/]$/.test(before);
  const isCompound = /^[-–]/.test(after) && !isAfterHyphen;
  if (isCompound || !HashSet.has(STOP_WORDS, bare.toLowerCase())) return false;
  const isFirst = !/[\p{L}\p{N}]/u.test(before);
  const isEdge = isFirst || !/[\p{L}\p{N}]/u.test(after) || /[:?!.]["“‘’”]?\s+["“‘]?$/.test(before);
  return !isEdge || (!isFirst && (isAfterHyphen || /^[-–—/]/.test(after)));
};

const titleWord =
  (isUpper: boolean): Change =>
  (word, at, whole) => {
    const lower = isUpper ? word.toLowerCase() : word;
    if (continuesWord(whole, at)) return lower;
    const bare = word.replace(/^[^\p{L}\p{N}]+/u, "").replace(/[^\p{L}\p{N}.]+$/u, "");
    const before = whole.slice(0, at);
    // The "x" of "07-x", and the "β" of "β-carotene".
    if ((/\d[-–]$/.test(before) && bare.length === 1) || /^\p{Script=Greek}$/u.test(bare)) {
      return word;
    }
    if (isMinor(bare, before, whole.slice(at + word.length))) {
      return isUpper || upperFirst(bare.toLowerCase()) === bare ? word.toLowerCase() : word;
    }
    // A word with a capital anywhere is as its author wants it.
    return !isUpper && (/\p{Lu}/u.test(word) || /^[^\p{L}]*\d/u.test(word))
      ? word
      : upperFirst(lower);
  };

const sentenceWord =
  (isUpper: boolean): Change =>
  (word, at, whole) => {
    const lowered = isUpper ? word.toLowerCase() : word;
    return startsText(whole, at) && !/\p{Lu}/u.test(lowered) ? upperFirst(lowered) : lowered;
  };

/**
 * Applies a text case. Title case is English's, so it needs English text.
 *
 * @since 0.9.0
 */
export const applyTextCase = (
  output: Output,
  textCase: CslTextCase,
  isEnglish: boolean,
): Output => {
  // One word in capitals is an abbreviation, not a title someone typed in capitals.
  const whole = plainText(output);
  const isUpper = !hasLower(whole) && /\p{Lu}{2}.*\s.*\p{Lu}{2}/u.test(whole);
  return Match.value(textCase).pipe(
    Match.when("lowercase", () => eachWord(output, (word) => word.toLowerCase())),
    Match.when("uppercase", () => eachWord(output, (word) => word.toUpperCase())),
    Match.when("capitalize-first", () =>
      eachWord(output, (word, at, all) => (startsText(all, at) ? upperFirst(word) : word)),
    ),
    Match.when("capitalize-all", () =>
      eachWord(output, (word, at, all) =>
        continuesWord(all, at) || /[-–—/]$/.test(all.slice(0, at)) ? word : upperFirst(word),
      ),
    ),
    Match.when("sentence", () => eachWord(output, sentenceWord(isUpper))),
    Match.when("title", () => (isEnglish ? eachWord(output, titleWord(isUpper)) : output)),
    Match.exhaustive,
  );
};
