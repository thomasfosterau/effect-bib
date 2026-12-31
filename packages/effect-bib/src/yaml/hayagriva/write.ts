/**
 * The Hayagriva writer: a record's container, collection, event and
 * original variables become parents. Hayagriva rejects a whole file for one
 * field it cannot read, so a value that does not fit its field is left out.
 * Internal; the public surface is `toHayagriva`.
 *
 * @module effect-bib/yaml/hayagriva/write
 * @since 0.6.0
 */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import type * as Schema from "effect/Schema";
import { type BiblioRecord, type CslDate, type CslName, sanitiseText } from "../../Record.ts";
import { stripCslMarkup } from "../../render/markup.ts";
import { entry } from "../values.ts";
import { writeDate, writeFormatted, writePerson } from "./text.ts";
import { isWhole, ROLES, writing } from "./types.ts";

type Entries = ReadonlyArray<readonly [string, Schema.Json]>;

/** A variable that may be absent. */
const present = Option.fromUndefinedOr;

/** A formattable string, with its short form where there is one. */
const formatted = (key: string, value?: string, short?: string): Entries =>
  entry(
    key,
    Option.map(Option.flatMap(present(value), writeFormatted), (long) =>
      Option.match(Option.flatMap(present(short), writeFormatted), {
        onNone: (): Schema.Json => long,
        onSome: (brief): Schema.Json => ({ value: long, short: brief }),
      }),
    ),
  );

/** A plain string, its CSL markup dropped. */
const plain = (key: string, value?: string): Entries =>
  entry(
    key,
    Option.flatMap(present(value), (text) => sanitiseText(stripCslMarkup(text), Infinity)),
  );

/** A string its field takes only in the form `pattern` gives. */
const matching = (key: string, pattern: RegExp, value?: string): Entries =>
  entry(
    key,
    Option.filter(present(value), (text) => pattern.test(text)),
  );

/** A date. */
const date = (key: string, value?: CslDate): Entries =>
  entry(key, Option.flatMap(present(value), writeDate));

/** A list's one value alone, else the list; `None` when it is empty. */
const oneOrMany = (list: readonly Schema.Json[]): Option.Option<Schema.Json> =>
  list.length > 1 ? Option.some(list) : Array.head(list);

/** A person, or a list of them. */
const names = (key: string, value: readonly CslName[] = []): Entries =>
  entry(key, oneOrMany(Array.getSomes(Array.map(value, writePerson))));

/** A nested mapping, left out when empty. */
const mapping = (key: string, entries: Entries): Entries =>
  Array.isReadonlyArrayEmpty(entries) ? [] : [[key, Record.fromEntries(entries)]];

/** A publisher: its name, or a mapping with its place too. */
function publisher(name?: string, place?: string): Entries {
  const location = formatted("location", place);
  if (Array.isReadonlyArrayEmpty(location)) return formatted("publisher", name);
  const named = formatted("name", name);
  // A place alone is the entry's own `location`.
  return Array.isReadonlyArrayEmpty(named)
    ? location
    : mapping("publisher", [...named, ...location]);
}

/** An absolute URL, with the day it was visited. */
function url(record: BiblioRecord): Entries {
  const value = Option.filter(present(record.URL), (text) => URL.canParse(text));
  return entry(
    "url",
    Option.map(value, (text): Schema.Json =>
      Option.match(Option.flatMap(present(record.accessed), writeDate), {
        onNone: () => text,
        onSome: (visited) => ({ value: text, date: visited }),
      }),
    ),
  );
}

/** A parent of type `type`, or none when it would say nothing. */
const parent = (type: string, entries: Entries): readonly Schema.JsonObject[] =>
  Array.isReadonlyArrayEmpty(entries) ? [] : [Record.fromEntries([["type", type], ...entries])];

/** One or many parents. */
const parents = (list: readonly Schema.JsonObject[]): Entries => entry("parent", oneOrMany(list));

/** The series or multi-volume work a record belongs to. */
const collection = (record: BiblioRecord): readonly Schema.JsonObject[] =>
  parent("anthology", [
    ...formatted("title", record["collection-title"]),
    ...names("editor", record["collection-editor"]),
    ...plain("volume", record["collection-number"]),
  ]);

/** The people whose role is neither author nor editor. */
function affiliated(record: BiblioRecord): Entries {
  const groups = Array.flatMap(ROLES, ([role, variable]) => {
    const list = names("names", record[variable]);
    return Array.isReadonlyArrayEmpty(list) ? [] : [Record.fromEntries([["role", role], ...list])];
  });
  return Array.isReadonlyArrayEmpty(groups) ? [] : [["affiliated", groups]];
}

/** The variables of a contained work that describe its container. */
const containerFields = (record: BiblioRecord): Entries => [
  ...names("editor", record.editor),
  ...plain("volume", record.volume),
  ...plain("issue", record.issue),
  ...plain("edition", record.edition),
  ...matching("volume-total", COUNT, record["number-of-volumes"]),
  ...publisher(record.publisher, record["publisher-place"]),
];

/** A whole number small enough for Hayagriva. */
const COUNT = /^\d{1,9}$/;

/** A Unicode language identifier of a language, and optionally a script, a region and variants. */
const LANGUAGE =
  /^[a-z]{2,3}(?:-[A-Z][a-z]{3})?(?:-(?:[A-Z]{2}|\d{3}))?(?:-(?:[a-z\d]{5,8}|\d[a-z\d]{3}))*$/;

/** The serial numbers of the entry itself, and of its container. */
function serials(record: BiblioRecord): readonly [own: Entries, container: Entries] {
  const { isbn, issn, doi, pmid, pmcid, arxiv } = record.identifiers;
  return [
    [
      ...plain("serial", record.number),
      ...plain("version", record.version),
      ...plain("doi", doi),
      ...plain("pmid", pmid),
      ...plain("pmcid", pmcid),
      ...plain("arxiv", arxiv),
    ],
    [...plain("isbn", isbn), ...plain("issn", issn)],
  ];
}

/** The types whose own `location` is where they took place. */
const isEvent = (type: string): boolean => type === "exhibition" || type === "performance";

/** The parents that are not the container: the event, the repository and the original. */
function otherParents(record: BiblioRecord, type: string): readonly Schema.JsonObject[] {
  const event = [
    ...formatted("title", record["event-title"]),
    ...date("date", record["event-date"]),
    ...(isEvent(type) ? [] : formatted("location", record["event-place"])),
  ];
  return [
    // A talk is told from an article by its conference.
    ...(record.type === "speech"
      ? [Record.fromEntries([["type", "conference"], ...event])]
      : parent("conference", event)),
    ...parent("repository", formatted("title", record.source)),
    ...parent("original", [
      ...formatted("title", record["original-title"]),
      ...names("author", record["original-author"]),
      ...date("date", record["original-date"]),
      ...publisher(record["original-publisher"], record["original-publisher-place"]),
    ]),
  ];
}

/**
 * Writes one record as the mapping of a Hayagriva entry.
 *
 * @category internal
 * @since 0.6.0
 */
export function entryJson(record: BiblioRecord): Schema.JsonObject {
  const { type, parent: needed } = writing(record.type);
  const series = collection(record);
  const others = otherParents(record, type);
  const [ownSerials, containerSerials] = serials(record);
  const titled = [
    ...formatted("title", record["container-title"], record["container-title-short"]),
    ...names("author", record["container-author"]),
  ];
  // Only a whole work's parent reads as its collection.
  const isContained =
    Option.isSome(needed) ||
    Array.isReadonlyArrayNonEmpty(titled) ||
    (Array.isReadonlyArrayNonEmpty(series) && !isWhole(type));
  const container = Record.fromEntries([
    ["type", Option.getOrElse(needed, () => "misc")] as const,
    ...titled,
    ...containerFields(record),
    ...mapping("serial-number", containerSerials),
    ...parents(series),
  ]);
  return Record.fromEntries([
    ["type", type] as const,
    ...formatted("title", record.title, record["title-short"]),
    ...names("author", record.author),
    ...date("date", record.issued),
    ...(isContained ? [] : containerFields(record)),
    ...(isEvent(type) ? formatted("location", record["event-place"]) : []),
    ...formatted("organization", record.authority),
    ...affiliated(record),
    ...plain("chapter", record["chapter-number"]),
    ...plain("page-range", record.page),
    ...matching("page-total", COUNT, record["number-of-pages"]),
    ...plain("runtime", record.dimensions),
    ...url(record),
    ...mapping("serial-number", isContained ? ownSerials : [...ownSerials, ...containerSerials]),
    ...matching("language", LANGUAGE, record.language),
    ...formatted("genre", record.genre),
    ...formatted("archive", record.archive),
    ...formatted("archive-location", record["archive-place"]),
    ...formatted("call-number", record["call-number"]),
    ...formatted("note", record.note),
    ...formatted("abstract", record.abstract),
    ...parents(isContained ? [container, ...others] : [...series, ...others]),
  ]);
}
