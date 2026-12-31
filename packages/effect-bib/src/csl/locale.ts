/**
 * CSL 1.0.2 locales: the `<locale>` XML of the
 * [CSL locales repository](https://github.com/citation-style-language/locales)
 * parsed into typed data — terms (`et al.`, `edited by`, `pp.`, ordinals,
 * month names) in their long and short forms, date formats, and the
 * punctuation-in-quote flag — with the fallback chain
 * `de-AT` → `de-DE` → `en-US`: a locale inherits every term it does not
 * define from the next locale in its chain.
 *
 * @module effect-bib/csl/locale
 * @since 0.8.0
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as String from "effect/String";
import {
  attr,
  attrTrimmed,
  kid,
  kids,
  prop,
  readXmlRoot,
  textOf,
  CslXmlError,
  type XmlTree,
} from "./xml.ts";

/**
 * One term's singular and plural forms.
 *
 * @since 0.8.0
 */
export interface CslTermForms {
  readonly single?: string;
  readonly multiple?: string;
}

/**
 * A locale term in its long and short forms (`<term name="page" form="short">`
 * holds the abbreviated `p.` / `pp.`).
 *
 * @since 0.8.0
 */
export interface CslTerm {
  readonly long?: CslTermForms;
  readonly short?: CslTermForms;
}

/**
 * One `date-part` of a locale date format.
 *
 * @since 0.8.0
 */
export interface CslDatePart {
  readonly name: "year" | "month" | "day";
  readonly form?: string;
  readonly range?: string;
}

/**
 * A locale `<date>` format, e.g. `form="numeric"` with month / day / year
 * parts.
 *
 * @since 0.8.0
 */
export interface CslDateFormat {
  readonly form?: string;
  readonly dateParts: readonly CslDatePart[];
}

/**
 * A parsed CSL locale: an id (`xml:lang`), the punctuation-in-quote flag,
 * its terms keyed by name, and its date formats.
 *
 * @since 0.8.0
 */
export interface CslLocale {
  readonly id: string;
  readonly punctuationInQuote: boolean;
  readonly terms: HashMap.HashMap<string, CslTerm>;
  readonly dateFormats: readonly CslDateFormat[];
}

/** One `<term>` element: its name, optional `form`, and single / multiple texts. */
const termOf = (tree: XmlTree): Option.Option<readonly [string, CslTerm]> =>
  Option.map(attr(tree, "name"), (name) => {
    const form = attr(tree, "form");
    const single = Option.flatMap(kid(tree, "single"), textOf);
    const multiple = Option.flatMap(kid(tree, "multiple"), textOf);
    const forms: CslTermForms = {
      ...prop("single", single),
      ...prop("multiple", multiple),
    };
    const term: CslTerm =
      Option.getOrElse(form, () => "long") === "short" ? { short: forms } : { long: forms };
    return [name, term] as const;
  });

/** Merges `term` into `existing`, filling the forms the existing term lacks. */
const mergeTerm = (existing: CslTerm, term: CslTerm): CslTerm => {
  return {
    ...prop("long", Option.fromNullishOr(existing.long ?? term.long)),
    ...prop("short", Option.fromNullishOr(existing.short ?? term.short)),
  };
};

/** One `<date>` element of a locale. */
const dateFormatOf = (tree: XmlTree): CslDateFormat => {
  const form = attr(tree, "form");
  const dateParts = Array.getSomes(
    Array.map(kids(tree, "date-part"), (part) =>
      Option.map(
        Array.findFirst(["year", "month", "day"] as const, (candidate) =>
          Option.contains(attrTrimmed(part, "name"), candidate),
        ),
        (name): CslDatePart => ({
          name,
          ...prop("form", attr(part, "form")),
          ...prop("range", attr(part, "range")),
        }),
      ),
    ),
  );
  return {
    ...prop("form", form),
    dateParts,
  };
};

/** Parses a decoded `<locale>` root element tree into a {@link CslLocale} (total: the root is checked by `readXmlRoot`). */
const localeOf = (root: XmlTree): CslLocale => {
  const terms = Array.reduce(
    kids(
      Option.getOrElse(kid(root, "terms"), () => root),
      "term",
    ),
    HashMap.empty<string, CslTerm>(),
    (acc, entry) =>
      Option.match(termOf(entry), {
        onNone: () => acc,
        onSome: ([name, term]) =>
          Option.match(HashMap.get(acc, name), {
            onNone: () => HashMap.set(acc, name, term),
            onSome: (current) => HashMap.set(acc, name, mergeTerm(current, term)),
          }),
      }),
  );
  const punctuationInQuote =
    Option.getOrElse(attr(root, "punctuation-in-quote"), () => "false") === "true";
  const dateFormats = Array.getSomes(
    Array.map(kids(root, "date"), (date) => {
      const format = dateFormatOf(date);
      return Array.isReadonlyArrayNonEmpty(format.dateParts) ? Option.some(format) : Option.none();
    }),
  );
  return {
    id: Option.getOrElse(attr(root, "xml:lang"), () => "en-US"),
    punctuationInQuote,
    terms,
    dateFormats,
  };
};

/**
 * The CSL locale operations: {@link CslLocale.fromXml} parses locale XML,
 * {@link CslLocale.fallbackChain} and {@link CslLocale.resolve} implement the
 * `de-AT` → `de-DE` → `en-US` fallback, {@link CslLocale.term} reads a term.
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
   * import { CslLocale } from "@thomasfosterau/effect-bib/Csl"
   *
   * const xml = `<locale xmlns="http://purl.org/net/xbiblio/csl" version="1.0" xml:lang="en-US">
   *   <terms><term name="et-al"><single>et al.</single></term></terms>
   * </locale>`
   * const locale = Effect.runSync(CslLocale.fromXml(xml))
   * assert.strictEqual(locale.id, "en-US")
   * ```
   *
   * @since 0.8.0
   */
  fromXml: (xml: string): Effect.Effect<CslLocale, CslXmlError> =>
    Effect.map(readXmlRoot(xml, "locale"), localeOf),

  /**
   * The fallback chain of a locale id: the id itself, each shorter prefix
   * (`de-AT` → `de`), then `en-US`. A bare-language entry (`de`) is
   * resolved against any available `de-*` locale by {@link CslLocale.resolve},
   * so `de-AT` falls back to `de-DE` before `en-US`.
   *
   * @since 0.8.0
   */
  fallbackChain: (id: string): readonly string[] => {
    const parts = Array.filter(id.split("-"), String.isNonEmpty);
    const prefixes = Array.makeBy(parts.length, (index) =>
      parts.slice(0, parts.length - index).join("-"),
    );
    const chain = Array.filter(
      prefixes,
      (candidate, index) => prefixes.indexOf(candidate) === index,
    );
    return chain.includes("en-US") ? chain : Array.append(chain, "en-US");
  },

  /**
   * Resolves a locale id against the available locales, following the
   * {@link CslLocale.fallbackChain}: the first available locale in the chain
   * wins, and a bare-language entry matches any available locale of that
   * language (`de` matches `de-DE`). The result inherits every term,
   * date format and the punctuation-in-quote flag it does not define from
   * the later locales in its chain. `Option.none()` when no locale in the
   * chain is available.
   *
   * @since 0.8.0
   */
  resolve: (id: string, available: Iterable<CslLocale>): Option.Option<CslLocale> => {
    const locales = Array.fromIterable(available);
    const byId = HashMap.fromIterable(Array.map(locales, (locale) => [locale.id, locale] as const));
    const matches = (candidate: string): boolean =>
      Option.isSome(HashMap.get(byId, candidate)) ||
      (!candidate.includes("-") &&
        Array.some(locales, (locale) => locale.id.startsWith(`${candidate}-`)));
    return Option.flatMap(Array.findFirst(CslLocale.fallbackChain(id), matches), (candidate) =>
      Option.map(
        Option.orElse(HashMap.get(byId, candidate), () =>
          Array.findFirst(locales, (locale) => locale.id.startsWith(`${candidate}-`)),
        ),
        (base) => mergeChain(base, locales),
      ),
    );
  },

  /**
   * Reads a term of a locale: `form` picks the short (`p.`) or long (`page`)
   * form when the term has one, `plural` the single or multiple text.
   * `Option.none()` when the locale has no such term.
   *
   * @since 0.8.0
   */
  term: (
    locale: CslLocale,
    name: string,
    options: { readonly form?: "long" | "short"; readonly plural?: "single" | "multiple" } = {},
  ): Option.Option<string> => {
    const term = HashMap.get(locale.terms, name);
    if (Option.isNone(term)) return Option.none();
    const forms =
      options.form === "short"
        ? (term.value.short ?? term.value.long)
        : (term.value.long ?? term.value.short);
    if (forms === undefined) return Option.none();
    const plural = options.plural ?? "single";
    return Option.fromNullishOr(forms[plural === "multiple" ? "multiple" : "single"]);
  },
} as const;

/** The locales of a resolved chain, nearest first. */
const initialChain = (first: CslLocale): CslLocale[] => Array.of(first);

const chainOf = (first: CslLocale, available: readonly CslLocale[]): readonly CslLocale[] =>
  Array.reduce(
    CslLocale.fallbackChain(first.id).slice(1),
    initialChain(first),
    (chain, candidate) => {
      const exact = Option.getOrUndefined(
        Array.findFirst(available, (locale) => locale.id === candidate),
      );
      const byLanguage = candidate.includes("-")
        ? undefined
        : Option.getOrUndefined(
            Array.findFirst(
              available,
              (locale) => locale.id.startsWith(`${candidate}-`) && !chain.includes(locale),
            ),
          );
      const match = exact ?? byLanguage;
      return match !== undefined && !chain.includes(match) ? [...chain, match] : chain;
    },
  );

/** Merges a chain of locales, nearest first: each term / date format / flag the nearer locales lack falls through. */
const mergeChain = (first: CslLocale, available: readonly CslLocale[]): CslLocale => {
  const chain = chainOf(first, available);
  const terms = Array.reduce(chain, HashMap.empty<string, CslTerm>(), (acc, locale) =>
    HashMap.reduce(locale.terms, acc, (inner, term, name) =>
      Option.match(HashMap.get(inner, name), {
        onNone: () => HashMap.set(inner, name, term),
        onSome: (current) => HashMap.set(inner, name, mergeTerm(current, term)),
      }),
    ),
  );
  const dateFormats = Array.flatMap(chain, (locale) => locale.dateFormats);
  // Nearest locale in the chain wins for the flag.
  const punctuationInQuote = chain[0]?.punctuationInQuote ?? false;
  return { id: first.id, punctuationInQuote, terms, dateFormats };
};

/**
 * The built-in US-English CSL locale, matching the terms of the CSL
 * `en-US` locale a style is authored against. Styles resolved without a
 * locale render against this one.
 *
 * @since 0.8.0
 */
export const enCslLocale: CslLocale = {
  id: "en-US",
  punctuationInQuote: true,
  terms: HashMap.fromIterable<string, CslTerm>([
    ["and", { long: { single: "and" } }],
    ["et-al", { long: { single: "et al." } }],
    [
      "editor",
      {
        long: { single: "editor", multiple: "editors" },
        short: { single: "ed.", multiple: "eds." },
      },
    ],
    ["edited-by", { long: { single: "edited by" } }],
    [
      "translator",
      {
        long: { single: "translator", multiple: "translators" },
        short: { single: "trans.", multiple: "trans." },
      },
    ],
    [
      "page",
      { long: { single: "page", multiple: "pages" }, short: { single: "p.", multiple: "pp." } },
    ],
    [
      "volume",
      {
        long: { single: "volume", multiple: "volumes" },
        short: { single: "vol.", multiple: "vols." },
      },
    ],
    [
      "issue",
      { long: { single: "issue", multiple: "issues" }, short: { single: "no.", multiple: "nos." } },
    ],
    [
      "chapter",
      {
        long: { single: "chapter", multiple: "chapters" },
        short: { single: "chap.", multiple: "chaps." },
      },
    ],
    [
      "figure",
      {
        long: { single: "figure", multiple: "figures" },
        short: { single: "fig.", multiple: "figs." },
      },
    ],
    [
      "table",
      {
        long: { single: "table", multiple: "tables" },
        short: { single: "tbl.", multiple: "tbls." },
      },
    ],
    [
      "book",
      { long: { single: "book", multiple: "books" }, short: { single: "bk.", multiple: "bks." } },
    ],
    [
      "article",
      {
        long: { single: "article", multiple: "articles" },
        short: { single: "art.", multiple: "arts." },
      },
    ],
    [
      "section",
      {
        long: { single: "section", multiple: "sections" },
        short: { single: "sec.", multiple: "secs." },
      },
    ],
    [
      "paragraph",
      {
        long: { single: "paragraph", multiple: "paragraphs" },
        short: { single: "para.", multiple: "paras." },
      },
    ],
    [
      "verse",
      { long: { single: "verse", multiple: "verses" }, short: { single: "v.", multiple: "vv." } },
    ],
    [
      "line",
      { long: { single: "line", multiple: "lines" }, short: { single: "l.", multiple: "ll." } },
    ],
    [
      "note",
      { long: { single: "note", multiple: "notes" }, short: { single: "n.", multiple: "nn." } },
    ],
    [
      "opus",
      { long: { single: "opus", multiple: "opera" }, short: { single: "op.", multiple: "opp." } },
    ],
    ["no-date", { long: { single: "n.d." } }],
    ["circa", { long: { single: "circa" }, short: { single: "c." } }],
    ["open-quote", { long: { single: "“" } }],
    ["close-quote", { long: { single: "”" } }],
    ["open-inner-quote", { long: { single: "‘" } }],
    ["close-inner-quote", { long: { single: "’" } }],
    ["ordinal", { long: { single: "th" } }],
    ["ordinal-01", { long: { single: "st" } }],
    ["ordinal-02", { long: { single: "nd" } }],
    ["ordinal-03", { long: { single: "rd" } }],
    ...Array.map(
      [4, 5, 6, 7, 8, 9, 10],
      (count) =>
        [
          `ordinal-${globalThis.String(count).padStart(2, "0")}`,
          { long: { single: "th" } },
        ] as const,
    ),
    ["long-ordinal-01", { long: { single: "first" } }],
    ["long-ordinal-02", { long: { single: "second" } }],
    ["long-ordinal-03", { long: { single: "third" } }],
    ...Array.map(
      [4, 5, 6, 7, 8, 9, 10] as const,
      (count) =>
        [
          `long-ordinal-${globalThis.String(count).padStart(2, "0")}`,
          {
            long: {
              single:
                ["fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"][count - 4] ??
                "th",
            },
          },
        ] as const,
    ),
    ["month-01", { long: { single: "January" }, short: { single: "Jan" } }],
    ["month-02", { long: { single: "February" }, short: { single: "Feb" } }],
    ["month-03", { long: { single: "March" }, short: { single: "Mar" } }],
    ["month-04", { long: { single: "April" }, short: { single: "Apr" } }],
    ["month-05", { long: { single: "May" }, short: { single: "May" } }],
    ["month-06", { long: { single: "June" }, short: { single: "Jun" } }],
    ["month-07", { long: { single: "July" }, short: { single: "Jul" } }],
    ["month-08", { long: { single: "August" }, short: { single: "Aug" } }],
    ["month-09", { long: { single: "September" }, short: { single: "Sep" } }],
    ["month-10", { long: { single: "October" }, short: { single: "Oct" } }],
    ["month-11", { long: { single: "November" }, short: { single: "Nov" } }],
    ["month-12", { long: { single: "December" }, short: { single: "Dec" } }],
  ]),
  dateFormats: [
    {
      form: "long",
      dateParts: [{ name: "month", form: "long" }, { name: "day", form: "long" }, { name: "year" }],
    },
    {
      form: "short",
      dateParts: [
        { name: "month", form: "short" },
        { name: "day", form: "long" },
        { name: "year" },
      ],
    },
    {
      form: "numeric",
      dateParts: [
        { name: "month", form: "numeric-leading-zero" },
        { name: "day", form: "numeric-leading-zero" },
        { name: "year" },
      ],
    },
  ],
};
