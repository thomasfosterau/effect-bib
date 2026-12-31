/**
 * Property-based writer round trips over schema-derived records, valid unusual
 * dates, and strings biased toward format-significant characters.
 *
 * @module tests/unit/biblio-write-properties
 */

import { it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Array from "effect/Array";
import * as Equal from "effect/Equal";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import type * as Types from "effect/Types";
import { assert, describe, expect } from "vite-plus/test";
import {
  parseBibtex,
  parseCslYaml,
  parseRis,
  type ParseOutcome,
} from "@thomasfosterau/effect-bib/Parse";
import {
  BiblioRecord as BiblioRecordSchema,
  type BiblioRecord,
  type CslDate,
  type CslItemType,
  type CslJsonItem,
  type CslName,
  fromCslJson,
  toCslJson,
} from "@thomasfosterau/effect-bib/Record";
import { stripCslMarkup } from "@thomasfosterau/effect-bib/Render";
import { toBibtex, toCslYaml, toRis } from "@thomasfosterau/effect-bib/Write";

const parsedOne = (outcomes: readonly ParseOutcome[]): BiblioRecord => {
  expect(outcomes).toHaveLength(1);
  const outcome = outcomes[0];
  if (outcome?.outcome !== "parsed") assert.fail("expected one parsed record");
  return outcome.record;
};

const project = (record: BiblioRecord, keys: readonly string[]) =>
  Record.filter(toCslJson(record), (_, key) => keys.includes(key));

const isList = (value: Schema.Json): value is Schema.JsonArray => globalThis.Array.isArray(value);
const isObject = (value: Schema.Json): value is Schema.JsonObject =>
  Predicate.isObject(value) && !isList(value);

const optional = <A>(self: Arbitrary.Arbitrary<A>): Arbitrary.Arbitrary<Option.Option<A>> =>
  Arbitrary.all([Arbitrary.schema(Schema.Boolean), self]).pipe(
    Arbitrary.map(([present, value]) => (present ? Option.some(value) : Option.none())),
  );

const literals = <const A extends readonly [string, ...string[]]>(values: A) =>
  Arbitrary.schema(Schema.Literals(values));

const riskyText = Arbitrary.array(
  literals([
    "a",
    "Z",
    "0",
    " ",
    "  ",
    "\t",
    "\n",
    "\r\n",
    "{",
    "}",
    "{{}}",
    "\\",
    "%",
    "&",
    "#",
    "$",
    "_",
    "^",
    "~",
    "'",
    "''",
    '"',
    "`",
    "``",
    ":",
    ": ",
    "-",
    "--",
    "---",
    "…",
    "[",
    "]",
    ",",
    "? ",
    "# ",
    "---",
    "...",
    "&",
    "*",
    "!",
    "|",
    ">",
    "@",
    "`",
    "é",
    "ö",
    "’",
    "“",
    "”",
    "–",
    "—",
    "😀",
    "\\emph",
    "{nested}",
  ]),
  { maxLength: 6 },
).pipe(Arbitrary.map((parts) => parts.join("")));

const nameText = Arbitrary.array(
  literals(["A", "b", "0", " ", "  ", "\n", "-", "'", "`", "{", "}", "\\", "&", "é", "’"]),
  { maxLength: 4 },
).pipe(Arbitrary.map((parts) => parts.join("")));

const integer = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const year = integer(-1000, 2199).pipe(Arbitrary.map((value) => (value >= 0 ? value + 1 : value)));
const month = integer(1, 12);
const day = integer(1, 28);

const datePoint: Arbitrary.Arbitrary<number[]> = integer(1, 3).pipe(
  Arbitrary.flatMap((length) => {
    if (length === 1) return Arbitrary.map(year, (value) => [value]);
    if (length === 2) {
      return Arbitrary.map(Arbitrary.all([year, month]), ([first, second]) => [first, second]);
    }
    return Arbitrary.map(Arbitrary.all([year, month, day]), ([first, second, third]) => [
      first,
      second,
      third,
    ]);
  }),
);

const structuredDate: Arbitrary.Arbitrary<CslDate> = Arbitrary.all([
  Arbitrary.array(datePoint, { minLength: 1, maxLength: 2 }),
  optional(integer(1, 4)),
  Arbitrary.schema(Schema.Boolean),
]).pipe(
  Arbitrary.map(([parts, season, circa]) => {
    const date: Types.Mutable<CslDate> = { "date-parts": parts };
    if (Option.isSome(season) && parts.length === 1 && parts[0]?.length === 1) {
      date.season = season.value;
    }
    if (circa) date.circa = true;
    return date;
  }),
);

const literalDate = Arbitrary.map(
  literals(["forthcoming", "in press", "unknown", "n.d.", "BC 44"]),
  (literal): CslDate => ({ literal }),
);

const ordinaryDate: Arbitrary.Arbitrary<CslDate> = Arbitrary.schema(Schema.Boolean).pipe(
  Arbitrary.flatMap((structured) => (structured ? structuredDate : literalDate)),
);

const openDate: Arbitrary.Arbitrary<CslDate> = Arbitrary.all([
  literals(["/", "../"]),
  literals(["/", "/.."]),
  integer(1, 2200),
  month,
  day,
  Arbitrary.schema(Schema.Boolean),
  Arbitrary.schema(Schema.Boolean),
]).pipe(
  Arbitrary.map(([start, end, openYear, openMonth, openDay, full, openStart]) => {
    const point = full ? [openYear, openMonth, openDay] : [openYear];
    const text = `${openYear.toString().padStart(4, "0")}${full ? `-${openMonth.toString().padStart(2, "0")}-${openDay.toString().padStart(2, "0")}` : ""}`;
    return openStart
      ? { "date-parts": [[0], point], raw: `${start}${text}` }
      : { "date-parts": [point], raw: `${text}${end}` };
  }),
);

const dateArbitrary: Arbitrary.Arbitrary<CslDate> = integer(0, 2).pipe(
  Arbitrary.flatMap((kind) => (kind === 0 ? structuredDate : kind === 1 ? literalDate : openDate)),
);

type RecordField = readonly [
  key: keyof BiblioRecord,
  value: Option.Option<NonNullable<BiblioRecord[keyof BiblioRecord]>>,
];

const withFields = (type: CslItemType, fields: readonly RecordField[]): BiblioRecord => {
  const record: Types.Mutable<BiblioRecord> = {
    type,
    id: "property",
    "citation-key": "property",
    identifiers: {},
    provenance: { source: "manual" },
  };
  Array.forEach(fields, ([key, value]) => {
    if (Option.isSome(value)) Object.assign(record, { [key]: value.value });
  });
  return record;
};

const BIBTEX_KEYS = [
  "id",
  "citation-key",
  "type",
  "title",
  "title-short",
  "author",
  "editor",
  "container-title",
  "edition",
  "volume",
  "issue",
  "genre",
  "language",
  "keyword",
  "note",
  "abstract",
  "URL",
  "issued",
  "accessed",
  "event-date",
  "original-title",
];

const literalName = Arbitrary.map(riskyText, (literal): CslName => ({ literal }));

const bibtexRecord = Arbitrary.all({
  type: literals(["chapter", "paper-conference"]),
  title: riskyText,
  titleShort: optional(riskyText),
  authors: Arbitrary.array(literalName, { maxLength: 2 }),
  editors: Arbitrary.array(literalName, { maxLength: 2 }),
  containerTitle: optional(riskyText),
  edition: optional(riskyText),
  volume: optional(riskyText),
  issue: optional(riskyText),
  genre: optional(literals(["Field notes", "PhD thesis", "Technical report"])),
  language: optional(literals(["en-GB", "en-US", "de-DE", "fr-FR", "pt-BR"])),
  keyword: optional(riskyText),
  note: optional(riskyText),
  abstract: optional(riskyText),
  originalTitle: optional(riskyText),
  URL: optional(riskyText),
  issued: optional(dateArbitrary),
  accessed: optional(dateArbitrary),
  eventDate: optional(dateArbitrary),
}).pipe(
  Arbitrary.map((fields) =>
    withFields(fields.type, [
      ["title", Option.some(fields.title)],
      ["title-short", fields.titleShort],
      ["author", Option.some(fields.authors)],
      ["editor", Option.some(fields.editors)],
      ["container-title", fields.containerTitle],
      ["edition", fields.edition],
      ["volume", fields.volume],
      ["issue", fields.issue],
      ["genre", fields.genre],
      ["language", fields.language],
      ["keyword", fields.keyword],
      ["note", fields.note],
      ["abstract", fields.abstract],
      ["original-title", fields.originalTitle],
      ["URL", fields.URL],
      ["issued", fields.issued],
      ["accessed", fields.accessed],
      ["event-date", fields.eventDate],
    ]),
  ),
);

const CLASSIC_VERBATIM_KEYS = HashSet.make(
  "id",
  "citation-key",
  "type",
  "language",
  "URL",
  "issued",
  "accessed",
  "event-date",
);

const classicText = (value: Schema.Json): Schema.Json => {
  if (Predicate.isString(value)) return value.replaceAll("’", "'");
  if (isList(value)) return Array.map(value, classicText);
  if (isObject(value)) return Record.map(value, classicText);
  return value;
};

const expectedBibtex = (record: BiblioRecord, dialect: "biblatex" | "bibtex") => {
  const projected = project(fromCslJson(toCslJson(record)), BIBTEX_KEYS);
  return dialect === "biblatex"
    ? projected
    : Record.map(projected, (value, key) =>
        HashSet.has(CLASSIC_VERBATIM_KEYS, key) ? value : classicText(value),
      );
};

const personalName = Arbitrary.all({
  family: nameText,
  given: optional(nameText),
  suffix: optional(nameText),
}).pipe(
  Arbitrary.map((name) => {
    const result: Types.Mutable<CslName> = { family: name.family };
    if (Option.isSome(name.given)) result.given = name.given.value;
    if (Option.isSome(name.suffix)) result.suffix = name.suffix.value;
    return result;
  }),
);

const RIS_KEYS = [
  "id",
  "citation-key",
  "type",
  "title",
  "title-short",
  "author",
  "editor",
  "translator",
  "container-title",
  "container-title-short",
  "collection-title",
  "issued",
  "volume",
  "issue",
  "page",
  "edition",
  "publisher",
  "publisher-place",
  "URL",
  "language",
  "genre",
  "keyword",
  "abstract",
  "note",
];

const risRecord = Arbitrary.all({
  type: literals([
    "book",
    "article-journal",
    "article-magazine",
    "article-newspaper",
    "chapter",
    "paper-conference",
    "thesis",
    "report",
    "webpage",
    "dataset",
    "entry-encyclopedia",
    "entry-dictionary",
    "software",
    "patent",
    "manuscript",
    "map",
    "motion_picture",
    "song",
    "standard",
    "legal_case",
    "legislation",
    "bill",
    "hearing",
    "graphic",
    "pamphlet",
    "personal_communication",
    "post-weblog",
  ]),
  title: riskyText,
  titleShort: optional(riskyText),
  authors: Arbitrary.array(personalName, { maxLength: 2 }),
  editors: Arbitrary.array(personalName, { maxLength: 2 }),
  translators: Arbitrary.array(personalName, { maxLength: 2 }),
  containerTitle: optional(riskyText),
  containerTitleShort: optional(riskyText),
  collectionTitle: optional(riskyText),
  issued: optional(ordinaryDate),
  volume: optional(riskyText),
  issue: optional(riskyText),
  page: optional(riskyText),
  edition: optional(riskyText),
  publisher: optional(riskyText),
  publisherPlace: optional(riskyText),
  URL: optional(riskyText),
  language: optional(riskyText),
  genre: optional(riskyText),
  keyword: optional(riskyText),
  abstract: optional(riskyText),
  note: optional(riskyText),
}).pipe(
  Arbitrary.map((fields) =>
    withFields(fields.type, [
      ["title", Option.some(fields.title)],
      ["title-short", fields.titleShort],
      ["author", Option.some(fields.authors)],
      ["editor", Option.some(fields.editors)],
      ["translator", Option.some(fields.translators)],
      ["container-title", fields.containerTitle],
      ["container-title-short", fields.containerTitleShort],
      ["collection-title", fields.collectionTitle],
      ["issued", fields.issued],
      ["volume", fields.volume],
      ["issue", fields.issue],
      ["page", fields.page],
      ["edition", fields.edition],
      ["publisher", fields.publisher],
      ["publisher-place", fields.publisherPlace],
      ["URL", fields.URL],
      ["language", fields.language],
      ["genre", fields.genre],
      ["keyword", fields.keyword],
      ["abstract", fields.abstract],
      ["note", fields.note],
    ]),
  ),
);

const risText = (value: Option.Option<string>): Option.Option<string> =>
  Option.flatMap(value, (text) => {
    const clean = stripCslMarkup(text).replace(/\s+/g, " ").trim();
    return String.isEmpty(clean) ? Option.none() : Option.some(clean);
  });

const risNames = (names: Option.Option<readonly CslName[]>): Option.Option<Schema.JsonArray> =>
  Option.flatMap(names, (list) => {
    const clean = Array.filterMap(list, (name): Result.Result<Schema.JsonObject, void> => {
      const family = risText(Option.fromUndefinedOr(name.family));
      const given = risText(Option.fromUndefinedOr(name.given));
      const suffix = risText(Option.fromUndefinedOr(name.suffix));
      if (Option.isNone(family) && Option.isNone(given) && Option.isNone(suffix)) {
        return Result.failVoid;
      }
      const cleanName: Types.Mutable<Schema.JsonObject> = {};
      if (Option.isSome(family)) cleanName.family = family.value;
      if (Option.isSome(given)) cleanName.given = given.value;
      if (Option.isSome(suffix)) cleanName.suffix = suffix.value;
      return Result.succeed(cleanName);
    });
    return Array.match(clean, {
      onEmpty: () => Option.none<Schema.JsonArray>(),
      onNonEmpty: (values) => Option.some<Schema.JsonArray>(values),
    });
  });

const risDate = (date: Option.Option<CslDate>): Option.Option<Schema.JsonObject> =>
  Option.flatMap(date, (value) => {
    const first = value["date-parts"]?.[0];
    if (first !== undefined && Array.isReadonlyArrayNonEmpty(first)) {
      return Option.some<Schema.JsonObject>({ "date-parts": [first.slice(0, 3)] });
    }
    const literal = risText(Option.fromUndefinedOr(value.literal ?? value.raw));
    return Option.isSome(literal)
      ? Option.some<Schema.JsonObject>({ literal: literal.value })
      : Option.none();
  });

const risPage = (page: Option.Option<string>): Option.Option<string> =>
  Option.flatMap(page, (value) => {
    const [first = "", ...rest] = value.split(/\s*[-–]+\s*/);
    const start = risText(Option.some(first));
    const end = risText(Option.some(rest.join("-")));
    return Option.match(Option.all([start, end]), {
      onNone: () => Option.orElse(start, () => end),
      onSome: ([startPage, endPage]) => Option.some(`${startPage}-${endPage}`),
    });
  });

const risKeyword = (keyword: Option.Option<string>): Option.Option<string> =>
  Option.flatMap(keyword, (value) => {
    const clean = Array.getSomes(
      value.split(/\s*[,;]\s*/).map((part) => risText(Option.some(part))),
    );
    return Array.match(clean, {
      onEmpty: () => Option.none<string>(),
      onNonEmpty: (values) => Option.some(values.join(", ")),
    });
  });

const expectedRis = (record: BiblioRecord): CslJsonItem => {
  const expected: Types.Mutable<CslJsonItem> = {};
  const add = (key: string, value: Option.Option<Schema.Json>): void => {
    if (Option.isSome(value)) expected[key] = value.value;
  };
  add("id", Option.fromUndefinedOr(record.id));
  add("citation-key", Option.fromUndefinedOr(record["citation-key"]));
  add("type", Option.some(record.type));
  add("title", risText(Option.fromUndefinedOr(record.title)));
  add("title-short", risText(Option.fromUndefinedOr(record["title-short"])));
  add("author", risNames(Option.fromUndefinedOr(record.author)));
  add("editor", risNames(Option.fromUndefinedOr(record.editor)));
  add("translator", risNames(Option.fromUndefinedOr(record.translator)));
  add("container-title", risText(Option.fromUndefinedOr(record["container-title"])));
  add("container-title-short", risText(Option.fromUndefinedOr(record["container-title-short"])));
  add("collection-title", risText(Option.fromUndefinedOr(record["collection-title"])));
  add("issued", risDate(Option.fromUndefinedOr(record.issued)));
  add("volume", risText(Option.fromUndefinedOr(record.volume)));
  add("issue", risText(Option.fromUndefinedOr(record.issue)));
  add("page", risPage(Option.fromUndefinedOr(record.page)));
  add("edition", risText(Option.fromUndefinedOr(record.edition)));
  add("publisher", risText(Option.fromUndefinedOr(record.publisher)));
  add("publisher-place", risText(Option.fromUndefinedOr(record["publisher-place"])));
  add("URL", risText(Option.fromUndefinedOr(record.URL)));
  add("language", risText(Option.fromUndefinedOr(record.language)));
  add("genre", risText(Option.fromUndefinedOr(record.genre)));
  add("keyword", risKeyword(Option.fromUndefinedOr(record.keyword)));
  add("abstract", risText(Option.fromUndefinedOr(record.abstract)));
  add("note", risText(Option.fromUndefinedOr(record.note)));
  return expected;
};

const yamlText = Arbitrary.all([
  riskyText,
  literals(["\0", "\b", "\f", "\u0085", "\u2028", "\u2029"]),
]).pipe(Arbitrary.map(([text, control]) => `${text}${control}`));

const yamlRecord = Arbitrary.all([
  Arbitrary.schema(BiblioRecordSchema),
  yamlText,
  dateArbitrary,
]).pipe(
  Arbitrary.map(([record, text, issued]) =>
    Object.assign({}, record, {
      title: text,
      note: text,
      abstract: text,
      issued,
      extra: Object.assign({}, record.extra, {
        ' risky:{key}\\"\n': text,
        numeric: 42,
      }),
    }),
  ),
);

const YAML_NUMBER = /^[-+]?\d+(?:\.\d+)?$/;

const yamlNumbers = (value: Schema.Json, sequence = false): Schema.Json => {
  if (Predicate.isNumber(value)) {
    const text = value.toString();
    return sequence && YAML_NUMBER.test(text) ? Number(text) : text;
  }
  if (isList(value)) return Array.map(value, (entry) => yamlNumbers(entry, true));
  if (isObject(value)) return Record.map(value, (entry) => yamlNumbers(entry));
  return value;
};

const expectedYaml = (record: BiblioRecord) =>
  yamlNumbers(toCslJson(fromCslJson(toCslJson(record))));

describe("writer round-trip properties", () => {
  it.prop(
    "toBibtex (BibLaTeX) then parseBibtex preserves the modelled fields",
    [bibtexRecord],
    ([record]) => {
      const back = parsedOne(parseBibtex(toBibtex([record]), { mode: "lenient" }));
      return Equal.equals(project(back, BIBTEX_KEYS), expectedBibtex(record, "biblatex"));
    },
    { arbitrary: { runs: 80, size: 5, seed: 257001 } },
  );

  it.prop(
    "toBibtex (classic) then parseBibtex preserves the modelled fields",
    [bibtexRecord],
    ([record]) => {
      const back = parsedOne(
        parseBibtex(toBibtex([record], { dialect: "bibtex" }), { mode: "lenient" }),
      );
      return Equal.equals(project(back, BIBTEX_KEYS), expectedBibtex(record, "bibtex"));
    },
    { arbitrary: { runs: 80, size: 5, seed: 257002 } },
  );

  it.prop(
    "toRis then parseRis preserves the modelled fields",
    [risRecord],
    ([record]) => {
      const back = parsedOne(parseRis(toRis([record]), { mode: "lenient" }));
      return Equal.equals(project(back, RIS_KEYS), expectedRis(record));
    },
    { arbitrary: { runs: 80, size: 5, seed: 257003 } },
  );

  it.prop(
    "toCslYaml then parseCslYaml preserves the CSL projection",
    [yamlRecord],
    ([record]) => {
      const back = parsedOne(parseCslYaml(toCslYaml([record]), { mode: "lenient" }));
      return Equal.equals(toCslJson(back), expectedYaml(record));
    },
    { arbitrary: { runs: 40, size: 2, seed: 257004 } },
  );
});
