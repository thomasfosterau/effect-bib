/**
 * Citation keys for the writers: a record's own key where it has one,
 * cleaned of the characters a BibTeX key cannot hold, else a generated key.
 * The default is `authorYEARword`; callers can compile a JabRef-style pattern.
 * A key already taken gets a letter suffix (`a`, `b`, … `z`, `aa`, …), so
 * every entry of one output is distinct.
 *
 * @copyright Thomas Foster
 * @module effect-bib/write/keys
 * @since 0.1.0
 */

import * as Parser from "@thomasfosterau/effect-parse/Parser";
import * as Token from "@thomasfosterau/effect-parse/Token";
import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Match from "effect/Match";
import * as MutableHashSet from "effect/MutableHashSet";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { type BiblioRecord, type CslName, cslNameDisplay, yearOf } from "../Record.ts";
import { stripCslMarkup } from "../render/markup.ts";

/** Characters a BibTeX citation key cannot hold (BibTeX ends a key at them, or LaTeX reads them). */
const KEY_UNSAFE = /[\s,{}()"#%'=\\~]/g;

/** Title words a generated key skips. */
const STOP_WORDS = HashSet.make("a", "an", "the", "on", "of", "and", "in", "to", "for", "at");

/** The longest pattern accepted, and the most parts it may contain. */
const MAX_PATTERN_LENGTH = 1024;
const MAX_PATTERN_PARTS = 128;
const MAX_TRUNCATE = 1_000_000;

/** Lower-case ASCII letters and digits only: marks stripped, everything else dropped. */
const fold = (value: string): string =>
  value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

/**
 * A compiled citation-key pattern. Use {@link CitationKeyPattern.parse} to
 * construct one, or {@link CitationKeyPattern.default} for `authorYEARword`.
 *
 * @since 0.4.0
 */
export interface CitationKeyPattern {
  readonly _tag: "CitationKeyPattern";
  readonly source: string;
}

/**
 * A citation-key pattern that could not be parsed or validated. `offset` is
 * the UTF-16 position of the unsupported marker, modifier, or syntax error.
 *
 * @since 0.4.0
 */
export class InvalidKeyPattern extends Schema.TaggedError<
  InvalidKeyPattern,
  { readonly brand: unique symbol }
>()("InvalidKeyPattern", {
  pattern: Schema.String,
  offset: Schema.Int,
  marker: Schema.String,
  message: Schema.String,
}) {}

/**
 * Options for {@link citationKeys} and {@link toBibtex}.
 *
 * @since 0.4.0
 */
export interface CitationKeyOptions {
  readonly pattern?: CitationKeyPattern;
  readonly regenerate?: boolean;
}

type Modifier =
  | { readonly _tag: "lower" | "upper" | "abbr" }
  | { readonly _tag: "truncate"; readonly length: number };

type CompiledPart =
  | { readonly _tag: "literal"; readonly text: string }
  | { readonly _tag: "marker"; readonly marker: string; readonly modifiers: readonly Modifier[] }
  | { readonly _tag: "default" };

interface RawModifier {
  readonly text: string;
  readonly offset: number;
}

type RawPart =
  | { readonly _tag: "literal"; readonly text: string; readonly offset: number }
  | {
      readonly _tag: "marker";
      readonly marker: string;
      readonly modifiers: readonly RawModifier[];
      readonly offset: number;
    };

const COMPILED = new WeakMap<CitationKeyPattern, readonly CompiledPart[]>();
const DEFAULT_PARTS: readonly CompiledPart[] = [{ _tag: "default" }];

/** A typed parse failure at `offset`. */
const invalid = (
  pattern: string,
  offset: number,
  marker: string,
  reason: string,
): Result.Result<never, InvalidKeyPattern> =>
  Result.fail(
    new InvalidKeyPattern({
      pattern,
      offset,
      marker,
      message: `${reason} at offset ${offset}`,
    }),
  );

const rawModifier = Parser.map(
  Parser.withSpan(Token.takeTill(":]")),
  ([text, span]): RawModifier => ({ text, offset: span.start }),
);

const rawMarker = Parser.map(
  Parser.withSpan(
    Parser.delimited(
      Token.literal("["),
      Parser.seq(
        Token.takeTill(":]", { min: 1 }),
        Parser.repeat(Parser.preceded(Token.literal(":"), rawModifier)),
      ),
      Token.literal("]"),
    ),
  ),
  ([[marker, modifiers], span]): RawPart => ({
    _tag: "marker",
    marker,
    modifiers,
    offset: span.start,
  }),
);

const rawLiteral = Parser.map(
  Parser.withSpan(Token.takeTill("[", { min: 1 })),
  ([text, span]): RawPart => ({ _tag: "literal", text, offset: span.start }),
);

const patternGrammar = Parser.allConsuming(Parser.repeat(Parser.alt(rawMarker, rawLiteral)));

/** A record's own key: its `citation-key`, else a string `id`, cleaned of the
 * characters a key cannot hold; `None` when nothing usable is left.
 *
 * @since 0.1.0
 */
export function ownKey(record: BiblioRecord): Option.Option<string> {
  const candidate = Option.orElse(Option.fromUndefinedOr(record["citation-key"]), () =>
    Option.filter(Option.fromUndefinedOr(record.id), Predicate.isString),
  );
  return Option.filter(
    Option.map(candidate, (key) => key.replace(KEY_UNSAFE, "")),
    String.isNonEmpty,
  );
}

/** The first contributor's surname (a literal name's first word), folded. */
function authorPart(record: BiblioRecord): string {
  const names: readonly CslName[] = record.author ?? record.editor ?? [];
  return Option.match(Array.head(names), {
    onNone: () => "",
    onSome: (name) => fold(name.family ?? name.literal?.split(" ")[0] ?? name.given ?? ""),
  });
}

/** The significant title words, with their original spelling. */
function significantTitleWords(record: BiblioRecord): string[] {
  return Array.filter(String.split(stripCslMarkup(record.title ?? ""), /\s+/), (word) => {
    const folded = fold(word);
    return String.isNonEmpty(folded) && !HashSet.has(STOP_WORDS, folded);
  });
}

/** The first significant title word, folded. */
function titleWord(record: BiblioRecord): string {
  return Option.getOrElse(
    Array.findFirst(Array.map(significantTitleWords(record), fold), String.isNonEmpty),
    () => "",
  );
}

/**
 * A generated key: the first contributor's surname, the year and the first
 * significant title word (`harari2015sapiens`), in lower-case ASCII; `ref`
 * when the record has none of them.
 *
 * @since 0.1.0
 */
function generatedKey(record: BiblioRecord): string {
  const year = Option.match(yearOf(record.issued), {
    onNone: () => "",
    onSome: (yValue) => `${yValue}`,
  });
  const key = `${authorPart(record)}${year}${titleWord(record)}`;
  return String.isEmpty(key) ? "ref" : key;
}

/** Contributors used by author markers: authors, else editors. */
const contributors = (record: BiblioRecord): readonly CslName[] =>
  record.author ?? record.editor ?? [];

/** A surname or literal name for an author marker. */
const surname = (name: CslName): string => name.family ?? name.literal ?? name.given ?? "";

/** Display names joined with `separator`. */
function displayNames(names: Option.Option<readonly CslName[]>, separator: string): string {
  return Array.getSomes(
    Array.map(
      Option.getOrElse(names, () => []),
      cslNameDisplay,
    ),
  ).join(separator);
}

/** A word with an upper-case initial and lower-case remainder. */
const capitalise = (word: string): string =>
  `${word.slice(0, 1).toUpperCase()}${word.slice(1).toLowerCase()}`;

/** A special title marker's text, before final key cleaning. */
function titleMarker(record: BiblioRecord, marker: string): string {
  const words = significantTitleWords(record);
  const selected =
    marker === "veryshorttitle"
      ? words.slice(0, 1)
      : marker === "shorttitle"
        ? words.slice(0, 3)
        : words;
  return Array.map(selected, capitalise).join(" ");
}

/** The lowest page number in a CSL page field, as JabRef's `firstpage` reads it. */
function firstPage(record: BiblioRecord): string {
  const numbers = Array.map(
    Array.fromIterable((record.page ?? record["page-first"] ?? "").matchAll(/\d+/g)),
    (match) => Number(match[0]),
  );
  const lowest = Array.reduce(numbers, Number.POSITIVE_INFINITY, (total, second) =>
    Math.min(total, second),
  );
  return Number.isFinite(lowest) ? globalThis.String(lowest) : "";
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/** The issued date's month name. */
function month(record: BiblioRecord): string {
  const value = record.issued?.["date-parts"]?.[0]?.[1];
  return value === undefined ? "" : (MONTHS[value - 1] ?? "");
}

/** The issued date as ISO-like text, or its literal / raw form. */
function date(record: BiblioRecord): string {
  return (
    record.issued?.literal ??
    record.issued?.raw ??
    (record.issued?.["date-parts"]?.[0] ?? []).join("-")
  );
}

type SpecialField = "title" | "number" | "date" | "day" | "month" | "year" | "firstpage";

type GenericField =
  | readonly ["field", keyof BiblioRecord]
  | readonly ["identifier", keyof BiblioRecord["identifiers"]]
  | readonly ["names", "author" | "editor"]
  | readonly ["special", SpecialField];

/** Generic BibTeX / BibLaTeX field markers, keyed case-insensitively. */
const GENERIC_FIELDS = HashMap.fromIterable<string, GenericField>([
  ["abstract", ["field", "abstract"]],
  ["address", ["field", "publisher-place"]],
  ["annote", ["field", "annote"]],
  ["arxiv", ["identifier", "arxiv"]],
  ["author", ["names", "author"]],
  ["booktitle", ["field", "container-title"]],
  ["date", ["special", "date"]],
  ["day", ["special", "day"]],
  ["doi", ["identifier", "doi"]],
  ["edition", ["field", "edition"]],
  ["editor", ["names", "editor"]],
  ["entrytype", ["field", "type"]],
  ["firstpage", ["special", "firstpage"]],
  ["isbn", ["identifier", "isbn"]],
  ["issn", ["identifier", "issn"]],
  ["issue", ["field", "issue"]],
  ["journal", ["field", "container-title"]],
  ["journaltitle", ["field", "container-title"]],
  ["keyword", ["field", "keyword"]],
  ["keywords", ["field", "keyword"]],
  ["language", ["field", "language"]],
  ["langid", ["field", "language"]],
  ["location", ["field", "publisher-place"]],
  ["month", ["special", "month"]],
  ["note", ["field", "note"]],
  ["number", ["special", "number"]],
  ["page", ["field", "page"]],
  ["pages", ["field", "page"]],
  ["pmcid", ["identifier", "pmcid"]],
  ["pmid", ["identifier", "pmid"]],
  ["publisher", ["field", "publisher"]],
  ["series", ["field", "collection-title"]],
  ["shorttitle", ["field", "title-short"]],
  ["title", ["special", "title"]],
  ["type", ["field", "type"]],
  ["url", ["field", "URL"]],
  ["version", ["field", "version"]],
  ["volume", ["field", "volume"]],
  ["year", ["special", "year"]],
]);

/** Evaluates a generic field descriptor. */
function genericValue(record: BiblioRecord, field: GenericField): string {
  if (field[0] === "field") {
    const value = record[field[1]];
    return Predicate.isString(value) || Predicate.isNumber(value) ? globalThis.String(value) : "";
  }
  if (field[0] === "identifier") return record.identifiers[field[1]] ?? "";
  if (field[0] === "names") {
    return displayNames(Option.fromUndefinedOr(record[field[1]]), " and ");
  }
  const special = field[1];
  if (special === "title") return stripCslMarkup(record.title ?? "");
  if (special === "number") return record.issue ?? record.number ?? "";
  if (special === "date") return date(record);
  if (special === "day") return globalThis.String(record.issued?.["date-parts"]?.[0]?.[2] ?? "");
  if (special === "month") return month(record);
  if (special === "firstpage") return firstPage(record);
  return Option.getOrElse(Option.map(yearOf(record.issued), globalThis.String), () => "");
}

/** Whether a marker is in the documented pattern subset. */
function supportedMarker(marker: string): boolean {
  const counted = /^authors([1-9]\d*)$/.exec(marker);
  const count = counted?.[1] === undefined ? Number.NaN : Number(counted[1]);
  const validCount = Number.isSafeInteger(count) && count <= MAX_TRUNCATE;
  return (
    marker === "auth" ||
    marker === "authors" ||
    marker === "authEtAl" ||
    marker === "title" ||
    marker === "shorttitle" ||
    marker === "veryshorttitle" ||
    marker === "firstpage" ||
    (counted !== null && validCount) ||
    Option.isSome(HashMap.get(GENERIC_FIELDS, marker.toLowerCase()))
  );
}

/** Compiles one modifier, rejecting unsupported names and unsafe counts. */
function compileModifier(
  pattern: string,
  modifier: RawModifier,
): Result.Result<Modifier, InvalidKeyPattern> {
  if (modifier.text === "lower" || modifier.text === "upper" || modifier.text === "abbr") {
    return Result.succeed({ _tag: modifier.text });
  }
  const truncate = /^truncate(0|[1-9]\d*)$/.exec(modifier.text);
  const length = truncate?.[1] === undefined ? Number.NaN : Number(truncate[1]);
  return Number.isSafeInteger(length) && length <= MAX_TRUNCATE
    ? Result.succeed({ _tag: "truncate", length })
    : invalid(pattern, modifier.offset, modifier.text, "Unsupported key-pattern modifier");
}

/** Compiles and validates one parsed part. */
function compilePart(
  pattern: string,
  part: RawPart,
): Result.Result<CompiledPart, InvalidKeyPattern> {
  return Match.valueTags(part, {
    literal: ({ text }): Result.Result<CompiledPart, InvalidKeyPattern> =>
      Result.succeed({ _tag: "literal", text }),
    marker: (raw): Result.Result<CompiledPart, InvalidKeyPattern> => {
      if (!supportedMarker(raw.marker)) {
        return invalid(pattern, raw.offset, raw.marker, "Unsupported key-pattern marker");
      }
      return Result.map(
        Result.all(Array.map(raw.modifiers, (modifier) => compileModifier(pattern, modifier))),
        (modifiers): CompiledPart => ({
          _tag: "marker",
          marker: raw.marker,
          modifiers,
        }),
      );
    },
  });
}

/** Parses and compiles a JabRef-style citation-key pattern. */
function parsePattern(pattern: string): Result.Result<CitationKeyPattern, InvalidKeyPattern> {
  if (String.isEmpty(pattern)) return invalid(pattern, 0, "", "Empty citation-key pattern");
  if (pattern.length > MAX_PATTERN_LENGTH) {
    return invalid(pattern, MAX_PATTERN_LENGTH, "", "Citation-key pattern is too long");
  }
  const parsed = Parser.parse(patternGrammar, pattern);
  if (Result.isFailure(parsed)) {
    return invalid(
      pattern,
      parsed.failure.offset,
      pattern.slice(parsed.failure.offset, parsed.failure.offset + 1),
      "Invalid citation-key pattern",
    );
  }
  if (parsed.success.length > MAX_PATTERN_PARTS) {
    return invalid(
      pattern,
      parsed.success[MAX_PATTERN_PARTS]?.offset ?? pattern.length,
      "",
      "Citation-key pattern has too many parts",
    );
  }
  const compiled = Result.all(Array.map(parsed.success, (part) => compilePart(pattern, part)));
  if (Result.isFailure(compiled)) return Result.fail(compiled.failure);
  const result: CitationKeyPattern = { _tag: "CitationKeyPattern", source: pattern };
  COMPILED.set(result, compiled.success);
  return Result.succeed(result);
}

/** The default pattern object, registered with today's exact generator. */
const defaultPattern: CitationKeyPattern = {
  _tag: "CitationKeyPattern",
  source: "authorYEARword",
};
COMPILED.set(defaultPattern, DEFAULT_PARTS);

/**
 * Citation-key pattern compilation. `parse` accepts literal text, the special
 * markers `auth`, `authors`, `authEtAl`, `authorsN`, `title`, `shorttitle`,
 * `veryshorttitle` and `firstpage`, generic entry fields such as `YEAR`, and
 * the left-to-right modifiers `lower`, `upper`, `abbr` and `truncateN`.
 * `default` preserves the original lower-case `authorYEARword` generator.
 * Patterns are bounded to 1024 characters and 128 parts; author counts and
 * truncation lengths are at most 1,000,000.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import { fromCslJson } from "@thomasfosterau/effect-bib/Record"
 * import { CitationKeyPattern, citationKeys } from "@thomasfosterau/effect-bib/Write"
 *
 * const record = fromCslJson({
 *   type: "book",
 *   title: "The Origin of Species",
 *   author: [{ family: "Doe", given: "Jane" }],
 *   issued: { "date-parts": [[2020]] },
 * })
 * assert.deepStrictEqual(citationKeys([record]), ["doe2020origin"])
 *
 * const parsed = CitationKeyPattern.parse("[auth:lower]_[shorttitle]_[YEAR]")
 * assert.strictEqual(parsed._tag, "Success")
 * if (parsed._tag === "Success") {
 *   assert.deepStrictEqual(
 *     citationKeys([record], { pattern: parsed.success, regenerate: true }),
 *     ["doe_OriginSpecies_2020"],
 *   )
 * }
 * ```
 *
 * @since 0.4.0
 */
export const CitationKeyPattern = {
  parse: parsePattern,
  default: defaultPattern,
};

/** A special author marker's text, before modifiers and final key cleaning. */
function authorMarker(record: BiblioRecord, marker: string): string {
  const names = contributors(record);
  if (marker === "auth") {
    return Option.match(Array.head(names), { onNone: () => "", onSome: surname });
  }
  if (marker === "authors") return Array.map(names, surname).join(" ");
  const counted = /^authors([1-9]\d*)$/.exec(marker);
  if (counted?.[1] !== undefined) {
    const count = Number(counted[1]);
    const selected = names.slice(0, count);
    return `${Array.map(selected, surname).join(" ")}${names.length > count ? " EtAl" : ""}`;
  }
  const first = Array.head(names);
  const second = Array.get(names, 1);
  if (Option.isNone(first)) return "";
  if (Option.isSome(second)) {
    return names.length === 2
      ? `${surname(first.value)} ${surname(second.value)}`
      : `${surname(first.value)} EtAl`;
  }
  return surname(first.value);
}

/** Expands one marker before modifiers and final key cleaning. */
function markerValue(record: BiblioRecord, marker: string): string {
  if (
    marker === "auth" ||
    marker === "authors" ||
    marker === "authEtAl" ||
    /^authors[1-9]\d*$/.test(marker)
  ) {
    return authorMarker(record, marker);
  }
  if (marker === "title" || marker === "shorttitle" || marker === "veryshorttitle") {
    return titleMarker(record, marker);
  }
  if (marker === "firstpage") return firstPage(record);
  const field = Option.getOrUndefined(HashMap.get(GENERIC_FIELDS, marker.toLowerCase()));
  return field === undefined ? "" : genericValue(record, field);
}

/** Applies modifiers from left to right. */
function modified(value: string, modifiers: readonly Modifier[]): string {
  return Array.reduce(modifiers, value, (text, modifier) =>
    Match.valueTags(modifier, {
      lower: () => text.toLowerCase(),
      upper: () => text.toUpperCase(),
      abbr: () =>
        Array.getSomes(
          Array.map(String.split(text, /\s+/), (word) => Array.head(Array.fromIterable(word))),
        ).join(""),
      truncate: ({ length }) => text.slice(0, length).trimEnd(),
    }),
  );
}

/** Expands a compiled pattern and removes every character BibTeX keys cannot hold. */
function patternedKey(record: BiblioRecord, parts: readonly CompiledPart[]): string {
  const key = Array.map(parts, (part) =>
    Match.valueTags(part, {
      default: () => generatedKey(record),
      literal: ({ text }) => text,
      marker: ({ marker, modifiers }) => modified(markerValue(record, marker), modifiers),
    }),
  ).join("");
  const clean = key.replace(KEY_UNSAFE, "");
  return String.isEmpty(clean) ? "ref" : clean;
}

/** The `index`th letter suffix: `a` … `z`, then `aa`, `ab`, …. */
function suffix(index: number): string {
  const letter = globalThis.String.fromCharCode(97 + (index % 26));
  return index < 26 ? letter : `${suffix(Math.floor(index / 26) - 1)}${letter}`;
}

/** The first of `key`, `key`+`a`, `key`+`b`, … not yet taken. */
function unused(taken: MutableHashSet.MutableHashSet<string>, key: string, index: number): string {
  if (index > 0 && !MutableHashSet.has(taken, `${key}${suffix(index - 1)}`))
    return `${key}${suffix(index - 1)}`;
  if (index === 0 && !MutableHashSet.has(taken, key)) return key;
  return unused(taken, key, index + 1);
}

/**
 * One distinct citation key per record, in order. By default a record's own
 * key is kept and only missing keys are generated; `regenerate: true` replaces
 * every key. `pattern` defaults to {@link CitationKeyPattern.default}. Every
 * generated key is cleaned of {@link KEY_UNSAFE}; collisions receive the same
 * `a` … `z`, `aa` … suffixes as before, and title markers use the original
 * stop-word list.
 *
 * @since 0.1.0
 */
export function citationKeys(
  records: readonly BiblioRecord[],
  options: CitationKeyOptions = {},
): string[] {
  const pattern = options.pattern ?? CitationKeyPattern.default;
  const parts = COMPILED.get(pattern) ?? DEFAULT_PARTS;
  const taken = MutableHashSet.empty<string>();
  return Array.map(records, (record) => {
    const generated = () => patternedKey(record, parts);
    const key = unused(
      taken,
      options.regenerate === true ? generated() : Option.getOrElse(ownKey(record), generated),
      0,
    );
    MutableHashSet.add(taken, key);
    return key;
  });
}
