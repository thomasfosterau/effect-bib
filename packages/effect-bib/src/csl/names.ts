/**
 * Name lists: how a style writes one name, joins several, and cuts a long
 * list short.
 *
 * @module effect-bib/csl/names
 * @since 0.9.0
 */

import { constant } from "effect/Function";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as String from "effect/String";
import type { CslName } from "../Record.ts";
import type {
  CslNameNode,
  CslNameOptions,
  CslNamePart,
  CslNamesNode,
  CslPrecedes,
  CslStyleAst,
} from "./ast.ts";
import { CslLocale, type CslLocale as Locale } from "./locale.ts";
import { affixed, formatted, fromField, isEmpty, joined, type Output, text } from "./output.ts";
import type { CslAffixes, CslFormatting } from "./shared.ts";
import { applyTextCase } from "./text-case.ts";
import { prop } from "./xml.ts";

/**
 * How much of a given name tells two people apart: none, initials, or all of it.
 *
 * @since 0.9.0
 */
export type GivenLevel = 0 | 1 | 2;

/**
 * What makes a cite's names differ from another's that would look the same.
 *
 * @since 0.9.0
 */
export interface NameDistinction {
  /** Names to show beyond those the style does. */
  readonly extraNames: number;
  readonly given: (name: CslName, index: number) => GivenLevel;
}

/**
 * @since 0.9.0
 */
export const noDistinction: NameDistinction = { extraNames: 0, given: () => 0 };

/**
 * Everything a name list is written by, with inheritance settled.
 *
 * @since 0.9.0
 */
export interface NameStyle {
  readonly options: CslNameOptions;
  readonly node: Omit<CslNameNode, "options">;
  readonly etAl: CslFormatting & { readonly term?: string };
  readonly locale: Locale;
  readonly ast: CslStyleAst;
  readonly distinction: NameDistinction;
  /** Whether it is for sorting, which has its own rule for particles. */
  readonly isSorting: boolean;
}

// ── One name ──────────────────────────────────────────────────────────────

/** A family name apart from the particle it starts with. */
const familyApart = (family: string): Pick<CslName, "family" | "non-dropping-particle"> => {
  const [, particle, rest] =
    /^((?:\p{Ll}[\p{Ll}.]*[ -]|\p{Ll}{0,3}['’](?=\p{L})|['’]\p{Ll} )+)(.+)$/u.exec(family) ?? [];
  return particle === undefined || rest === undefined
    ? { family }
    : { family: rest, "non-dropping-particle": particle.trim() };
};

/** A given name apart from the particle it ends with. */
const givenApart = (given: string): Pick<CslName, "given" | "dropping-particle"> => {
  const [, rest, particle] = /^(.*?\S)\s+((?:\p{Ll}[\p{Ll}.'’]*\s*)+)$/u.exec(given) ?? [];
  return rest === undefined || particle === undefined
    ? {}
    : { given: rest, "dropping-particle": particle };
};

/** A given name apart from the suffix some records keep at its end: "John, Jr.". */
const suffixApart = (given: string): Pick<CslName, "given" | "suffix"> => {
  const [, rest, bang = "", suffix] = /^([^,]*\S),(!?)\s*(\S.*)$/u.exec(given) ?? [];
  return rest === undefined || suffix === undefined
    ? {}
    : { given: rest, suffix: `${bang}${suffix}` };
};

/** A particle at the start of a family name or the end of a given name, if the record has none apart. */
const withParticles = (name: CslName): CslName => {
  if (
    name["non-dropping-particle"] !== undefined ||
    name["dropping-particle"] !== undefined ||
    name.family === undefined
  ) {
    return name;
  }
  if (/^".*"$/.test(name.family)) return { ...name, family: name.family.slice(1, -1) };
  const whole = {
    ...name,
    ...(name.suffix === undefined && suffixApart(name.given ?? "")),
  };
  return { ...whole, ...familyApart(name.family), ...givenApart(whole.given ?? "") };
};

/** Whether a name is in letters that are written given name first, with a space. */
const isRomanesque = (name: CslName): boolean =>
  /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Thai}\p{Script=Armenian}\p{Script=Georgian}\p{Script=Devanagari}]/u.test(
    `${name.family ?? ""}${name.given ?? ""}`,
  ) || !/\p{L}/u.test(`${name.family ?? ""}${name.given ?? ""}`);

/** `Jean-Luc K.` as the style writes initials: `J.-L.K.`. */
const initialsOf = (given: string, style: NameStyle, whole: boolean): string => {
  const mark = style.options.initializeWith ?? "";
  const keepHyphen = style.ast.initializeWithHyphen;
  const words = given.replace(/\./g, ". ").split(/\s+/);
  const written = Array.reduce(Array.filter(words, String.isNonEmpty), "", (before, word) => {
    const isInitial = /^(?:\p{Lu}|\p{L}+\.)-?$/u.test(word);
    const isParticle = /^\p{Ll}/u.test(word);
    if (isParticle || (!whole && !isInitial)) {
      const gap = String.isEmpty(before) || before.endsWith(" ") ? "" : " ";
      return `${before}${gap}${word} `;
    }
    const parts = Array.filter(word.split(/[-‐]/), String.isNonEmpty);
    const initials = Array.filterMap(parts, (part, index) => {
      // "Guo-ping" is "G.", and "Ph." is short already.
      if (index > 0 && /^\p{Ll}/u.test(part)) return Result.failVoid;
      const short = part.endsWith(".") ? part.slice(0, -1) : (/\p{L}/u.exec(part) ?? [""])[0];
      return Result.succeed(`${upperFirst(short)}${mark}`);
    });
    const startsHyphen = /^[-‐]/.test(word);
    const lead = startsHyphen && keepHyphen ? `${before.trimEnd()}-` : before;
    return `${lead}${Array.join(
      Array.map(initials, (each, index) =>
        index < initials.length - 1 && keepHyphen ? each.trimEnd() : each,
      ),
      keepHyphen ? "-" : "",
    )}`;
  });
  return written.trim();
};

const upperFirst = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);

const givenText = (name: CslName, style: NameStyle, level: GivenLevel): string => {
  const given = (name.given ?? "").trim();
  const { initialize = true, initializeWith } = style.options;
  if (initializeWith === undefined || level === 2) return given;
  return initialsOf(given, style, initialize);
};

const partOutput = (value: string, part: CslNamePart, style: NameStyle): Output => {
  const plain = fromField(value);
  return formatted(
    part,
    part.textCase === undefined
      ? plain
      : applyTextCase(plain, part.textCase, style.locale.id.startsWith("en")),
  );
};

/** Parts of a name with a space between, unless one ends in a mark that joins. */
const spacedOutput = (parts: readonly { readonly plain: string; readonly output: Output }[]) =>
  Array.reduce(
    Array.filter(parts, ({ output }) => !isEmpty(output)),
    { plain: "", output: Array.empty<Output[number]>() },
    (before, part) => ({
      plain: part.plain,
      output: [
        ...before.output,
        ...(String.isEmpty(before.plain) || /['’\-–ʼ]$/.test(before.plain) ? [] : text(" ")),
        ...part.output,
      ],
    }),
  ).output;

/** The parts of a name as the style writes them. */
interface NameParts {
  readonly family: string;
  /** The given name, or its initials. */
  readonly given: string;
  readonly dropping: string;
  readonly nonDropping: string;
  readonly suffix: string;
}

/** How the style writes each part of a name. */
const partsIn = (style: NameStyle) => {
  const { family = {}, given = {} } = style.node;
  const familyAffixes: CslAffixes = family;
  const givenAffixes: CslAffixes = given;
  const familyPart = (value: string) => ({
    plain: value,
    output: partOutput(value, family, style),
  });
  return {
    familyPart,
    givenPart: (value: string) => ({ plain: value, output: partOutput(value, given, style) }),
    asFamily: (output: Output) => affixed(familyAffixes, output),
    asGiven: (output: Output) => affixed(givenAffixes, output),
    familyWith: (particle: string, value: string): Output =>
      affixed(familyAffixes, spacedOutput([familyPart(particle), familyPart(value)])),
  };
};

/** "Family, Given". */
const inverted = (parts: NameParts, style: NameStyle): Output => {
  const { asGiven, familyPart, familyWith, givenPart } = partsIn(style);
  const demote = style.ast.demoteNonDroppingParticle;
  const isDemoted = demote === "display-and-sort" || (demote === "sort-only" && style.isSorting);
  const rest = asGiven(
    spacedOutput([
      givenPart(parts.given),
      givenPart(parts.dropping),
      familyPart(isDemoted ? parts.nonDropping : ""),
    ]),
  );
  return joined(
    [familyWith(isDemoted ? "" : parts.nonDropping, parts.family), rest, fromField(parts.suffix)],
    style.options.sortSeparator ?? ", ",
  );
};

/** "Given Family". */
const inOrder = (parts: NameParts, style: NameStyle): Output => {
  const { asFamily, asGiven, familyPart, givenPart } = partsIn(style);
  const { suffix } = parts;
  // A suffix that starts with "!" has a comma before it: "King, Jr.".
  const isApart = suffix.startsWith("!");
  const given = givenPart(parts.given);
  const main = spacedOutput([
    { plain: given.plain, output: asGiven(given.output) },
    {
      plain: "",
      output: asFamily(
        spacedOutput([
          givenPart(parts.dropping),
          familyPart(parts.nonDropping),
          familyPart(parts.family),
          { plain: suffix, output: isApart ? [] : fromField(suffix) },
        ]),
      ),
    },
  ]);
  return joined([main, isApart ? fromField(suffix.slice(1)) : []], ", ");
};

/** One name, `isInverted` family name first. */
const oneName = (
  raw: CslName,
  style: NameStyle,
  isInverted: boolean,
  level: GivenLevel,
): Output => {
  const name = withParticles(raw);
  const { asFamily, asGiven, familyPart, familyWith, givenPart } = partsIn(style);
  if (name.family === undefined) {
    return asFamily(familyPart(name.literal ?? name.given ?? "").output);
  }
  const nonDropping = name["non-dropping-particle"] ?? "";
  // Initials for a short name need the style to say how it writes them.
  const isShort = style.options.form === "short" && level === 0;
  if (isShort) return familyWith(nonDropping, name.family);
  if (!isRomanesque(name)) {
    return [
      ...familyWith(nonDropping, name.family),
      ...asGiven(givenPart(name.given ?? "").output),
    ];
  }
  const parts: NameParts = {
    family: name.family,
    given: givenText(name, style, level),
    dropping: name["dropping-particle"] ?? "",
    nonDropping,
    suffix: name.suffix ?? "",
  };
  return isInverted ? inverted(parts, style) : inOrder(parts, style);
};

// ── A list ────────────────────────────────────────────────────────────────

/** Whether a delimiter comes before the last name, or before "et al.". */
const precedes = (
  rule: CslPrecedes,
  count: number,
  isAfterInverted: boolean,
  contextual: number,
): boolean => {
  if (rule === "always") return true;
  if (rule === "never") return false;
  return rule === "after-inverted-name" ? isAfterInverted : count >= contextual;
};

/** How many names of a list show, and whether that is fewer than it has. */
interface Shown {
  readonly shown: number;
  readonly isCut: boolean;
}

/**
 * How many of a list's names show, and whether it is cut short.
 *
 * @since 0.9.0
 */
export const shownNames = (
  count: number,
  style: Pick<NameStyle, "options" | "distinction">,
): Shown => {
  const { etAlMin = Number.POSITIVE_INFINITY, etAlUseFirst = count } = style.options;
  if (count < etAlMin || etAlUseFirst >= count) return { shown: count, isCut: false };
  const shown = Math.min(count, etAlUseFirst + style.distinction.extraNames);
  return { shown, isCut: shown < count };
};

/**
 * Each name of a list as the style writes it, those cut off left out.
 *
 * @since 0.9.0
 */
export const eachName = (names: readonly CslName[], style: NameStyle): readonly Output[] => {
  const { shown } = shownNames(names.length, style);
  const order = style.options.nameAsSortOrder;
  return Array.map(names.slice(0, shown), (name, index): Output => [
    {
      kind: "mark",
      mark: "name",
      children: oneName(
        name,
        style,
        order === "all" || (order === "first" && index === 0),
        style.distinction.given(name, index),
      ),
    },
  ]);
};

/** Whether the style writes the name at `index` family name first. */
const invertsAt = (names: readonly CslName[], style: NameStyle, index: number): boolean =>
  names[index]?.family !== undefined &&
  (style.options.nameAsSortOrder === "all" ||
    (style.options.nameAsSortOrder === "first" && index === 0));

/** The end of a list cut short: "et al.", or the last name after an ellipsis. */
const cutEnd = (
  count: number,
  names: readonly CslName[],
  style: NameStyle,
  delimiter: string,
): Output => {
  const { options, locale } = style;
  const last = Array.last(names);
  if (options.etAlUseLast === true && names.length >= count + 2 && Option.isSome(last)) {
    return [
      ...text(`${delimiter}… `),
      ...oneName(last.value, style, options.nameAsSortOrder === "all", 0),
    ];
  }
  const term = Option.getOrElse(CslLocale.term(locale, style.etAl.term ?? "et-al"), constant(""));
  if (style.isSorting || String.isEmpty(term) || count === 0) return [];
  const hasDelimiter = precedes(
    options.delimiterPrecedesEtAl ?? "contextual",
    count,
    invertsAt(names, style, count - 1),
    2,
  );
  return [...text(hasDelimiter ? delimiter : " "), ...formatted(style.etAl, text(term))];
};

/**
 * A list of names already written, joined as the style wants.
 *
 * @since 0.9.0
 */
export const joinNames = (
  written: readonly Output[],
  names: readonly CslName[],
  style: NameStyle,
): Output => {
  const { options, locale } = style;
  const { delimiter = ", " } = options;
  const count = written.length;
  if (shownNames(names.length, style).isCut) {
    return [...joined(written, delimiter), ...cutEnd(count, names, style, delimiter)];
  }
  // Names sort by the people alone, without "and" or "et al.".
  if (options.and === undefined || style.isSorting || count < 2) return joined(written, delimiter);
  const and =
    options.and === "symbol"
      ? Option.getOrElse(CslLocale.term(locale, "and", { form: "symbol" }), constant("&"))
      : Option.getOrElse(CslLocale.term(locale, "and"), constant("and"));
  const hasDelimiter = precedes(
    options.delimiterPrecedesLast ?? "contextual",
    count,
    invertsAt(names, style, count - 2),
    3,
  );
  const between = hasDelimiter ? (/\s$/.test(delimiter) ? delimiter : `${delimiter} `) : " ";
  return [
    ...joined(written.slice(0, -1), delimiter),
    ...text(`${between}${and} `),
    ...Option.getOrElse(Array.last(written), constant([])),
  ];
};

/**
 * The style of a names node, with what the section and the style set for it.
 *
 * @since 0.9.0
 */
export const nameStyleOf = (
  node: Pick<CslNamesNode, "name" | "etAl">,
  inherited: CslNameOptions,
  rest: Omit<NameStyle, "options" | "node" | "etAl">,
  isSubsequent: boolean,
): NameStyle => {
  const { options: own, ...name } = node.name ?? { options: {} };
  const options = { ...inherited, ...own };
  return {
    ...rest,
    node: name,
    etAl: node.etAl ?? {},
    options: isSubsequent
      ? {
          ...options,
          ...prop("etAlMin", Option.fromNullishOr(options.etAlSubsequentMin ?? options.etAlMin)),
          ...prop(
            "etAlUseFirst",
            Option.fromNullishOr(options.etAlSubsequentUseFirst ?? options.etAlUseFirst),
          ),
        }
      : options,
  };
};
