/**
 * Property-based writer round trips over schema-derived records, valid unusual
 * dates, and strings biased toward format-significant characters.
 *
 * @module tests/unit/biblio-write-properties
 */

import { it } from "@effect/vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as Types from "effect/Types";
import { assert, describe, expect } from "vite-plus/test";
import {
  BiblioRecord as BiblioRecordSchema,
  type BiblioRecord,
  type CslDate,
  type CslItemType,
  type CslName,
  fromCslJson,
  parseBibtex,
  parseCslYaml,
  parseRis,
  type ParseOutcome,
  stripCslMarkup,
  toBibtex,
  toCslJson,
  toCslYaml,
  toRis,
} from "@thomasfosterau/effect-bib";

const parsedOne = (outcomes: readonly ParseOutcome[]): BiblioRecord => {
  expect(outcomes).toHaveLength(1);
  const outcome = outcomes[0];
  if (outcome?.outcome !== "parsed") assert.fail("expected one parsed record");
  return outcome.record;
};

const project = (record: BiblioRecord, keys: readonly string[]) =>
  R.filter(toCslJson(record), (_, key) => keys.includes(key));

const isList = (value: Schema.Json): value is Schema.JsonArray => globalThis.Array.isArray(value);
const isObject = (value: Schema.Json): value is Schema.JsonObject =>
  P.isObject(value) && !isList(value);

const optional = <A>(self: Arbitrary.Arbitrary<A>): Arbitrary.Arbitrary<A | undefined> =>
  Arbitrary.all([Arbitrary.schema(Schema.Boolean), self]).pipe(
    Arbitrary.map(([present, value]) => (present ? value : undefined)),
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
  Arbitrary.map(([parts, season, circa]) => ({
    "date-parts": parts,
    ...(season !== undefined && parts.length === 1 && parts[0]?.length === 1 ? { season } : {}),
    ...(circa ? { circa: true } : {}),
  })),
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
  Arbitrary.map(([start, end, year, month, day, full, openStart]) => {
    const point = full ? [year, month, day] : [year];
    const text = `${year.toString().padStart(4, "0")}${full ? `-${month.toString().padStart(2, "0")}-${day.toString().padStart(2, "0")}` : ""}`;
    return openStart
      ? { "date-parts": [[0], point], raw: `${start}${text}` }
      : { "date-parts": [point], raw: `${text}${end}` };
  }),
);

const date: Arbitrary.Arbitrary<CslDate> = integer(0, 2).pipe(
  Arbitrary.flatMap((kind) => (kind === 0 ? structuredDate : kind === 1 ? literalDate : openDate)),
);

const withFields = (type: CslItemType, fields: object): BiblioRecord =>
  Object.assign(
    {
      type,
      id: "property",
      "citation-key": "property",
      identifiers: {},
      provenance: { source: "manual" },
    } satisfies BiblioRecord,
    fields,
  );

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
  issued: optional(date),
  accessed: optional(date),
  eventDate: optional(date),
}).pipe(
  Arbitrary.map((fields) =>
    withFields(fields.type, {
      title: fields.title,
      "title-short": fields.titleShort,
      author: fields.authors,
      editor: fields.editors,
      "container-title": fields.containerTitle,
      edition: fields.edition,
      volume: fields.volume,
      issue: fields.issue,
      genre: fields.genre,
      language: fields.language,
      keyword: fields.keyword,
      note: fields.note,
      abstract: fields.abstract,
      "original-title": fields.originalTitle,
      URL: fields.URL,
      issued: fields.issued,
      accessed: fields.accessed,
      "event-date": fields.eventDate,
    }),
  ),
);

const CLASSIC_VERBATIM_KEYS = [
  "id",
  "citation-key",
  "type",
  "language",
  "URL",
  "issued",
  "accessed",
  "event-date",
];

const classicText = (value: Schema.Json): Schema.Json => {
  if (P.isString(value)) return value.replaceAll("’", "'");
  if (isList(value)) return Arr.map(value, classicText);
  if (isObject(value)) return R.map(value, classicText);
  return value;
};

const expectedBibtex = (record: BiblioRecord, dialect: "biblatex" | "bibtex") => {
  const projected = project(fromCslJson(toCslJson(record)), BIBTEX_KEYS);
  return dialect === "biblatex"
    ? projected
    : R.map(projected, (value, key) =>
        CLASSIC_VERBATIM_KEYS.includes(key) ? value : classicText(value),
      );
};

const personalName = Arbitrary.all({
  family: nameText,
  given: optional(nameText),
  suffix: optional(nameText),
}).pipe(
  Arbitrary.map((name) => ({
    family: name.family,
    ...(name.given !== undefined ? { given: name.given } : {}),
    ...(name.suffix !== undefined ? { suffix: name.suffix } : {}),
  })),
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
    withFields(fields.type, {
      title: fields.title,
      "title-short": fields.titleShort,
      author: fields.authors,
      editor: fields.editors,
      translator: fields.translators,
      "container-title": fields.containerTitle,
      "container-title-short": fields.containerTitleShort,
      "collection-title": fields.collectionTitle,
      issued: fields.issued,
      volume: fields.volume,
      issue: fields.issue,
      page: fields.page,
      edition: fields.edition,
      publisher: fields.publisher,
      "publisher-place": fields.publisherPlace,
      URL: fields.URL,
      language: fields.language,
      genre: fields.genre,
      keyword: fields.keyword,
      abstract: fields.abstract,
      note: fields.note,
    }),
  ),
);

const risText = (value: string | undefined): string | undefined => {
  if (value === undefined) return undefined;
  const clean = stripCslMarkup(value).replace(/\s+/g, " ").trim();
  return clean === "" ? undefined : clean;
};

const risNames = (names: readonly CslName[] | undefined): Schema.JsonArray | undefined => {
  if (names === undefined) return undefined;
  const clean = Arr.filterMap(names, (name): Result.Result<Schema.JsonObject, void> => {
    const family = risText(name.family);
    const given = risText(name.given);
    const suffix = risText(name.suffix);
    if (family === undefined && given === undefined && suffix === undefined) return Result.failVoid;
    const cleanName: Types.Mutable<Schema.JsonObject> = {};
    if (family !== undefined) cleanName.family = family;
    if (given !== undefined) cleanName.given = given;
    if (suffix !== undefined) cleanName.suffix = suffix;
    return Result.succeed(cleanName);
  });
  return clean.length === 0 ? undefined : clean;
};

const risDate = (date: CslDate | undefined): Schema.JsonObject | undefined => {
  if (date === undefined) return undefined;
  const first = date["date-parts"]?.[0];
  if (first !== undefined && first.length > 0) return { "date-parts": [first.slice(0, 3)] };
  const literal = risText(date.literal ?? date.raw);
  return literal === undefined ? undefined : { literal };
};

const risPage = (page: string | undefined): string | undefined => {
  if (page === undefined) return undefined;
  const [first = "", ...rest] = page.split(/\s*[-–]+\s*/);
  const start = risText(first);
  const end = risText(rest.join("-"));
  return start === undefined ? end : end === undefined ? start : `${start}-${end}`;
};

const risKeyword = (keyword: string | undefined): string | undefined => {
  if (keyword === undefined) return undefined;
  const clean = Arr.getSomes(
    keyword.split(/\s*[,;]\s*/).map((part) => Option.fromUndefinedOr(risText(part))),
  );
  return clean.length === 0 ? undefined : clean.join(", ");
};

const expectedRis = (record: BiblioRecord): Record<string, Schema.Json> => {
  const expected: Record<string, Schema.Json> = {};
  const add = (key: string, value: Schema.Json | undefined): void => {
    if (value !== undefined) expected[key] = value;
  };
  add("id", record.id);
  add("citation-key", record["citation-key"]);
  add("type", record.type);
  add("title", risText(record.title));
  add("title-short", risText(record["title-short"]));
  add("author", risNames(record.author));
  add("editor", risNames(record.editor));
  add("translator", risNames(record.translator));
  add("container-title", risText(record["container-title"]));
  add("container-title-short", risText(record["container-title-short"]));
  add("collection-title", risText(record["collection-title"]));
  add("issued", risDate(record.issued));
  add("volume", risText(record.volume));
  add("issue", risText(record.issue));
  add("page", risPage(record.page));
  add("edition", risText(record.edition));
  add("publisher", risText(record.publisher));
  add("publisher-place", risText(record["publisher-place"]));
  add("URL", risText(record.URL));
  add("language", risText(record.language));
  add("genre", risText(record.genre));
  add("keyword", risKeyword(record.keyword));
  add("abstract", risText(record.abstract));
  add("note", risText(record.note));
  return expected;
};

const yamlText = Arbitrary.all([
  riskyText,
  literals(["\0", "\b", "\f", "\u0085", "\u2028", "\u2029"]),
]).pipe(Arbitrary.map(([text, control]) => `${text}${control}`));

const yamlRecord = Arbitrary.all([Arbitrary.schema(BiblioRecordSchema), yamlText, date]).pipe(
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
  if (P.isNumber(value)) {
    const text = value.toString();
    return sequence && YAML_NUMBER.test(text) ? Number(text) : text;
  }
  if (isList(value)) return Arr.map(value, (entry) => yamlNumbers(entry, true));
  if (isObject(value)) return R.map(value, (entry) => yamlNumbers(entry));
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
      expect(project(back, BIBTEX_KEYS)).toEqual(expectedBibtex(record, "biblatex"));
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
      expect(project(back, BIBTEX_KEYS)).toEqual(expectedBibtex(record, "bibtex"));
    },
    { arbitrary: { runs: 80, size: 5, seed: 257002 } },
  );

  it.prop(
    "toRis then parseRis preserves the modelled fields",
    [risRecord],
    ([record]) => {
      const back = parsedOne(parseRis(toRis([record]), { mode: "lenient" }));
      expect(project(back, RIS_KEYS)).toEqual(expectedRis(record));
    },
    { arbitrary: { runs: 80, size: 5, seed: 257003 } },
  );

  it.prop(
    "toCslYaml then parseCslYaml preserves the CSL projection",
    [yamlRecord],
    ([record]) => {
      const back = parsedOne(parseCslYaml(toCslYaml([record]), { mode: "lenient" }));
      expect(toCslJson(back)).toEqual(expectedYaml(record));
    },
    { arbitrary: { runs: 40, size: 2, seed: 257004 } },
  );
});
