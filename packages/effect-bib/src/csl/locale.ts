/**
 * CSL 1.0.2 locales: the `<locale>` XML of the
 * [CSL locales repository](https://github.com/citation-style-language/locales)
 * parsed into typed data (terms in each of their forms, ordinals, date
 * formats and options), with the fallback chain `de-AT` → `de-DE` → `en-US`:
 * a locale inherits what it does not define from the next one in its chain.
 *
 * @module effect-bib/csl/locale
 * @since 0.8.0
 */

import { constant } from "effect/Function";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as String from "effect/String";
import {
  affixesOf,
  boolAttr,
  type CslAffixes,
  type CslFormatting,
  CslTextCase,
  enumAttr,
  formattingOf,
} from "./shared.ts";
import {
  attr,
  attrTrimmed,
  type CslXmlError,
  kid,
  kids,
  prop,
  rawAttr,
  rawText,
  readXmlRoot,
  type XmlTree,
} from "./xml.ts";

/**
 * A term's forms; each falls back to a nearer one, and all to `long`.
 *
 * @since 0.9.0
 */
export type CslTermForm = "long" | "short" | "verb" | "verb-short" | "symbol";

/**
 * One form of a term: its text for one, and for several.
 *
 * @since 0.8.0
 */
export interface CslTermForms {
  readonly single: string;
  readonly multiple: string;
}

/**
 * A locale term in the forms it has.
 *
 * @since 0.8.0
 */
export interface CslTerm {
  readonly forms: Readonly<Partial<Record<CslTermForm, CslTermForms>>>;
  /** A noun's gender, which an ordinal before it takes. */
  readonly gender?: string;
  /** Which part of a number an ordinal suffix goes by. */
  readonly match?: "last-digit" | "last-two-digits" | "whole-number";
}

/**
 * One `cs:date-part`, of a style's date or of a locale's date format.
 *
 * @since 0.8.0
 */
export interface CslDatePart extends CslAffixes, CslFormatting {
  readonly name: "year" | "month" | "day";
  readonly form?: string;
  readonly rangeDelimiter?: string;
  readonly textCase?: CslTextCase;
  readonly stripPeriods?: boolean;
}

/**
 * A locale's `text` or `numeric` date.
 *
 * @since 0.8.0
 */
export interface CslDateFormat {
  readonly delimiter?: string;
  readonly dateParts: readonly CslDatePart[];
}

/**
 * What one `<locale>` element defines, in a locale file or a style.
 *
 * @since 0.9.0
 */
export interface CslLocalePart {
  /** Its `xml:lang`; a style's may have none, and then goes for every locale. */
  readonly id?: string;
  readonly punctuationInQuote?: boolean;
  readonly limitDayOrdinals?: boolean;
  /** By name; an ordinal for one gender is under `ordinal-01/feminine`. */
  readonly terms: HashMap.HashMap<string, CslTerm>;
  readonly dateFormats: HashMap.HashMap<string, CslDateFormat>;
}

/**
 * A CSL locale.
 *
 * @since 0.8.0
 */
export interface CslLocale extends CslLocalePart {
  readonly id: string;
  /** Whether a comma or period after a closing quote moves inside it. */
  readonly punctuationInQuote: boolean;
  /** Whether only the first of a month is an ordinal ("1er", but "2"). */
  readonly limitDayOrdinals: boolean;
}

const FORMS = ["long", "short", "verb", "verb-short", "symbol"] as const;

/** A term's own spaces count, as in ` AD`; one that is only space is empty. */
const termText = (tree: XmlTree): string => {
  const written = rawText(tree).replace(/[ \t\r\n]+/g, " ");
  return String.isEmpty(written.trim()) ? "" : written;
};

const termOf = (tree: XmlTree): Option.Option<readonly [string, CslTerm]> =>
  Option.map(attr(tree, "name"), (name): readonly [string, CslTerm] => {
    const own = termText(tree);
    const childText = (child: string) =>
      Option.getOrElse(Option.map(kid(tree, child), termText), () => own);
    const form = Option.getOrElse(enumAttr(tree, "form", FORMS), () => "long" as const);
    const single = childText("single");
    const key = Option.match(attrTrimmed(tree, "gender-form"), {
      onNone: () => name,
      onSome: (gender) => `${name}/${gender}`,
    });
    return [
      key,
      {
        forms: {
          [form]: {
            single,
            multiple: Option.isSome(kid(tree, "multiple")) ? childText("multiple") : single,
          },
        },
        ...prop("gender", attrTrimmed(tree, "gender")),
        ...prop(
          "match",
          enumAttr(tree, "match", ["last-digit", "last-two-digits", "whole-number"]),
        ),
      },
    ] as const;
  });

/** `near` with the forms it lacks from `far`. */
const mergeTerm = (near: CslTerm, far: CslTerm): CslTerm => ({
  ...far,
  ...near,
  forms: { ...far.forms, ...near.forms },
});

/**
 * The `cs:date-part`s of a date.
 *
 * @since 0.9.0
 */
export const datePartsOf = (tree: XmlTree): readonly CslDatePart[] =>
  Array.getSomes(
    Array.map(kids(tree, "date-part"), (part) =>
      Option.map(enumAttr(part, "name", ["year", "month", "day"]), (name): CslDatePart => ({
        name,
        ...affixesOf(part),
        ...formattingOf(part),
        ...prop("form", attrTrimmed(part, "form")),
        ...prop("rangeDelimiter", rawAttr(part, "range-delimiter")),
        ...prop("textCase", enumAttr(part, "text-case", CslTextCase.literals)),
        ...prop("stripPeriods", boolAttr(part, "strip-periods")),
      })),
    ),
  );

/**
 * What a `<locale>` element defines.
 *
 * @since 0.9.0
 */
export const localePartOf = (root: XmlTree): CslLocalePart => {
  const options = kids(root, "style-options");
  const option = (name: string) =>
    Option.firstSomeOf(Array.map(options, (element) => boolAttr(element, name)));
  return {
    ...prop("id", attrTrimmed(root, "xml:lang")),
    ...prop("punctuationInQuote", option("punctuation-in-quote")),
    ...prop("limitDayOrdinals", option("limit-day-ordinals-to-day-1")),
    terms: Array.reduce(
      Array.flatMap(kids(root, "terms"), (terms) => kids(terms, "term")),
      HashMap.empty<string, CslTerm>(),
      (terms, element) =>
        Option.match(termOf(element), {
          onNone: constant(terms),
          onSome: ([name, term]) =>
            HashMap.set(
              terms,
              name,
              Option.match(HashMap.get(terms, name), {
                onNone: () => term,
                onSome: (earlier) => mergeTerm(term, earlier),
              }),
            ),
        }),
    ),
    dateFormats: HashMap.fromIterable(
      Array.map(
        kids(root, "date"),
        (date) =>
          [
            Option.getOrElse(attrTrimmed(date, "form"), constant("text")),
            { ...prop("delimiter", rawAttr(date, "delimiter")), dateParts: datePartsOf(date) },
          ] as const,
      ),
    ),
  };
};

const isOrdinal = (name: string): boolean => /^ordinal(?:-\d\d)?(?:\/|$)/.test(name);

/**
 * `near` with what it lacks from `far`.
 *
 * @since 0.9.0
 */
export const layered = (far: CslLocale, near: CslLocalePart): CslLocale => {
  // Ordinal suffixes only make sense together, so one replaces them all.
  const own = Array.some(Array.fromIterable(HashMap.keys(near.terms)), isOrdinal);
  const inherited = own ? HashMap.filter(far.terms, (_, name) => !isOrdinal(name)) : far.terms;
  return {
    id: near.id ?? far.id,
    punctuationInQuote: near.punctuationInQuote ?? far.punctuationInQuote,
    limitDayOrdinals: near.limitDayOrdinals ?? far.limitDayOrdinals,
    terms: HashMap.reduce(near.terms, inherited, (terms, term, name) =>
      HashMap.set(
        terms,
        name,
        Option.match(HashMap.get(terms, name), {
          onNone: () => term,
          onSome: (inheritedTerm) => mergeTerm(term, inheritedTerm),
        }),
      ),
    ),
    dateFormats: HashMap.union(far.dateFormats, near.dateFormats),
  };
};

/** A locale with nothing in it. */
const EMPTY: CslLocale = {
  id: "",
  punctuationInQuote: false,
  limitDayOrdinals: false,
  terms: HashMap.empty(),
  dateFormats: HashMap.empty(),
};

const fallbackChain = (id: string): readonly string[] => {
  const parts = Array.filter(id.split("-"), String.isNonEmpty);
  const prefixes = Array.map(parts, (_, index) => parts.slice(0, parts.length - index).join("-"));
  return Array.dedupe([...prefixes, "en-US"]);
};

/** The locale each language without a region stands for, where that isn't clear. */
const PRIMARY = HashMap.fromIterable([
  ["en", "en-US"],
  ["de", "de-DE"],
  ["es", "es-ES"],
  ["fr", "fr-FR"],
  ["pt", "pt-PT"],
  ["zh", "zh-CN"],
]);

/** The available locale a chain entry names: itself, or for a language one of its regions. */
const locate = (available: readonly CslLocale[], entry: string): Option.Option<CslLocale> => {
  const exact = (id: string) => Array.findFirst(available, (locale) => locale.id === id);
  return Option.firstSomeOf([
    exact(entry),
    Option.flatMap(HashMap.get(PRIMARY, entry), exact),
    entry.includes("-")
      ? Option.none()
      : Array.findFirst(available, (locale) => locale.id.startsWith(`${entry}-`)),
  ]);
};

/** The forms to try for a form, nearest first. */
const formChain = (form: CslTermForm): readonly CslTermForm[] =>
  form === "verb-short"
    ? ["verb-short", "verb", "long"]
    : form === "symbol"
      ? ["symbol", "short", "long"]
      : form === "long"
        ? ["long"]
        : [form, "long"];

/**
 * The CSL locale operations.
 *
 * @since 0.8.0
 */
export const CslLocale = {
  /**
   * Parses CSL locale XML (`<locale xml:lang="…">`) into a {@link CslLocale}.
   * Fails with {@link CslXmlError} on malformed or non-locale XML.
   *
   * @example
   * ```ts
   * import * as assert from "node:assert"
   * import * as Effect from "effect/Effect"
   * import * as Option from "effect/Option"
   * import { CslLocale } from "@thomasfosterau/effect-bib/Csl"
   *
   * const xml = `<locale xmlns="http://purl.org/net/xbiblio/csl" version="1.0" xml:lang="de-AT">
   *   <terms><term name="et-al">u. a.</term></terms>
   * </locale>`
   * const locale = Effect.runSync(CslLocale.fromXml(xml))
   *
   * assert.strictEqual(locale.id, "de-AT")
   * assert.deepStrictEqual(CslLocale.term(locale, "et-al"), Option.some("u. a."))
   * ```
   *
   * @since 0.8.0
   */
  fromXml: (xml: string): Effect.Effect<CslLocale, CslXmlError> =>
    Effect.map(readXmlRoot(xml, "locale"), (root) =>
      layered({ ...EMPTY, id: "en-US" }, localePartOf(root)),
    ),

  /**
   * The fallback chain of a locale id: the id itself, each shorter prefix
   * (`de-AT` → `de`), then `en-US`. {@link CslLocale.resolve} takes a bare
   * language for one of its regions, so `de-AT` falls back to `de-DE`.
   *
   * @since 0.8.0
   */
  fallbackChain,

  /**
   * Resolves a locale id against the available locales, along the
   * {@link CslLocale.fallbackChain}. The result has every term, date format
   * and option of the nearest locale that defines it. `Option.none()` when no
   * locale in the chain is available.
   *
   * @since 0.8.0
   */
  resolve: (id: string, available: Iterable<CslLocale>): Option.Option<CslLocale> => {
    const locales = Array.fromIterable(available);
    const chain = Array.dedupeWith(
      Array.getSomes(Array.map(fallbackChain(id), (entry) => locate(locales, entry))),
      (first, second) => first.id === second.id,
    );
    return Option.map(Array.head(chain), (nearest) => ({
      ...Array.reduceRight(chain, EMPTY, layered),
      punctuationInQuote: nearest.punctuationInQuote,
      limitDayOrdinals: nearest.limitDayOrdinals,
    }));
  },

  /**
   * Reads a term of a locale. A form the term lacks falls back to a nearer
   * one (`symbol` to `short`, all to `long`). `Option.none()` when the locale
   * has no such term.
   *
   * @since 0.8.0
   */
  term: (
    locale: CslLocale,
    name: string,
    options: { readonly form?: CslTermForm; readonly plural?: boolean } = {},
  ): Option.Option<string> =>
    Option.map(
      Option.flatMap(HashMap.get(locale.terms, name), ({ forms }) =>
        Option.firstSomeOf(
          Array.map(formChain(options.form ?? "long"), (form) => Option.fromNullishOr(forms[form])),
        ),
      ),
      ({ single, multiple }) => (options.plural === true ? multiple : single),
    ),
} as const;
