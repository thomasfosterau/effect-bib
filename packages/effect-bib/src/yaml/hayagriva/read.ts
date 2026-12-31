/**
 * The Hayagriva reader: an entry and its parents flattened into CSL's
 * variables. Internal; the public surface is `parseHayagriva`.
 *
 * @module effect-bib/yaml/hayagriva/read
 * @since 0.6.0
 */

import * as Array from "effect/Array";
import * as Equal from "effect/Equal";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  type Arxiv,
  decodeArxiv,
  decodeDoi,
  decodeIsbn,
  decodeIssn,
  decodePmcid,
  decodePmid,
} from "../../Identifiers.ts";
import { type ParseOutcome, type Settings, skipped } from "../../read/shared.ts";
import { type BiblioRecord, type CslName, fromCslJson, readCslName } from "../../Record.ts";
import { cleanText, entry, underPolicy } from "../values.ts";
import { readDate, readFormatted, readPerson } from "./text.ts";
import {
  cslType,
  defaultParent,
  type EntryType,
  isWhole,
  knownType,
  ROLES,
  roleVariable,
  type RoleVariable,
} from "./types.ts";

/** The most parents read of one entry, and the most levels kept of the parents beyond them. */
const MAX_PARENTS = 16;
const MAX_LEVELS = 4;

/** The most `affiliated` groups and serial number schemes read of one entry. */
const MAX_ROLES = 64;
const MAX_SERIALS = 64;

const field = Schema.optional(Schema.Unknown);

/** An entry or a parent, every field still untrusted. */
const Fields = Schema.Struct({
  type: field,
  title: field,
  author: field,
  date: field,
  parent: field,
  abstract: field,
  genre: field,
  editor: field,
  affiliated: field,
  "call-number": field,
  publisher: field,
  location: field,
  organization: field,
  issue: field,
  volume: field,
  "volume-total": field,
  chapter: field,
  edition: field,
  "page-range": field,
  "page-total": field,
  "time-range": field,
  runtime: field,
  url: field,
  "serial-number": field,
  language: field,
  archive: field,
  "archive-location": field,
  note: field,
});
type Fields = typeof Fields.Type;

const decodeFields = Schema.decodeUnknownOption(Fields);
const decodeFormatted = Schema.decodeUnknownOption(
  Schema.Struct({ value: field, short: field, verbatim: field }),
);
const decodePublisher = Schema.decodeUnknownOption(
  Schema.Struct({ name: Schema.Unknown, location: field }),
);
const decodeUrl = Schema.decodeUnknownOption(Schema.Struct({ value: field, date: field }));
const decodePerson = Schema.decodeUnknownOption(
  Schema.Struct({ name: field, "given-name": field, prefix: field, suffix: field }),
);
const decodeAffiliated = Schema.decodeUnknownOption(Schema.Struct({ role: field, names: field }));
const decodeSerials = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown));
const decodeArray = Schema.decodeUnknownOption(Schema.Array(Schema.Unknown));
const decodeText = Schema.decodeUnknownOption(Schema.Union([Schema.String, Schema.Finite]));
const decodeJson = Schema.decodeUnknownOption(Schema.Json);

/** One untrusted value: a field of an entry, or a part of one. */
interface Slot {
  readonly value?: unknown;
}

/** An entry or a parent with its type settled. */
interface Entry {
  readonly type: EntryType;
  readonly fields: Fields;
}

/** A field that holds one value or a list of them, as slots; at most `max`. */
const many = ({ value }: Slot, max: number): readonly Slot[] =>
  value === undefined
    ? []
    : Array.map(Option.getOrElse(decodeArray(value), () => [value]).slice(0, max), (item) => ({
        value: item,
      }));

/** Settles an entry's type, `fallback` when it names none that is known. */
const typed = (fields: Fields, fallback: EntryType): Entry => ({
  type: Option.getOrElse(
    Option.flatMap(decodeText(fields.type), (type) => knownType(String(type))),
    () => fallback,
  ),
  fields,
});

/** An entry's parents. */
const parentsOf = (child: Entry): readonly Entry[] =>
  Array.map(
    Array.getSomes(
      Array.map(many({ value: child.fields.parent }, MAX_PARENTS), ({ value }) =>
        decodeFields(value),
      ),
    ),
    (fields) => typed(fields, defaultParent(child.type)),
  );

/** The parents of an entry by what they are to it. */
interface Family {
  readonly types: readonly EntryType[];
  readonly container: Option.Option<Entry>;
  readonly collection: Option.Option<Entry>;
  readonly event: Option.Option<Entry>;
  readonly source: Option.Option<Entry>;
  readonly original: Option.Option<Entry>;
  /** The parents and grandparents no other member holds, nearest first. */
  readonly others: readonly Entry[];
}

/** Sorts an entry's parents and its container's. */
function familyOf(self: Entry): Family {
  const parents = parentsOf(self);
  const ofType = (...types: readonly EntryType[]): Option.Option<Entry> =>
    Array.findFirst(parents, (parent) => types.includes(parent.type));
  const event = ofType("conference", "exhibition");
  const source = ofType("repository");
  const original = ofType("original");
  const named = Array.getSomes([event, source, original]);
  const free = Array.filter(parents, (parent) => !named.includes(parent));
  // A whole work's parent is its collection, unless it is typed as nothing in particular.
  const isCollection = (parent: Entry): boolean => isWhole(self.type) && parent.type !== "misc";
  const container = Array.findFirst(free, (parent) => !isCollection(parent));
  const above = Option.match(container, { onNone: () => [], onSome: parentsOf });
  const collection = Option.orElse(Array.findFirst(free, isCollection), () => Array.head(above));
  const used = Array.getSomes([event, source, original, container, collection]);
  const beside = Array.filter([...parents, ...above], (parent) => !used.includes(parent));
  const beyond = Array.flatMap(
    Array.filter(used, (parent) => !Option.contains(container, parent)),
    parentsOf,
  );
  return {
    types: Array.map(parents, (parent) => parent.type),
    container,
    collection,
    event,
    source,
    original,
    others: withAncestors([...beside, ...beyond], MAX_LEVELS),
  };
}

/** Entries and their ancestors up to `levels` further, at most `MAX_PARENTS` of each level. */
function withAncestors(entries: readonly Entry[], levels: number): readonly Entry[] {
  const level = entries.slice(0, MAX_PARENTS);
  return levels === 0 || Array.isReadonlyArrayEmpty(level)
    ? level
    : [...level, ...withAncestors(Array.flatMap(level, parentsOf), levels - 1)];
}

/** A scalar as sanitised text. */
const scalar = ({ value }: Slot, config: Settings): Option.Option<string> =>
  cleanText(decodeText(value), config.maxFieldLength);

/** A formattable string's text and short form. */
interface Formatted {
  readonly text: Option.Option<string>;
  readonly short: Option.Option<string>;
}

/** Reads a formattable string: a scalar, or a mapping with its `value`. */
function formatted({ value }: Slot, config: Settings): Formatted {
  const mapping = decodeFormatted(value);
  const verbatim = Option.exists(mapping, (map) => map.verbatim === true);
  const read = (part: Slot): Option.Option<string> =>
    cleanText(
      Option.map(decodeText(part.value), (text) =>
        readFormatted(String(text), verbatim, config.cslMarkup),
      ),
      config.maxFieldLength,
    );
  return Option.match(mapping, {
    onNone: () => ({ text: read({ value }), short: Option.none() }),
    onSome: (map) => ({ text: read({ value: map.value }), short: read({ value: map.short }) }),
  });
}

/** Reads one person: `von Last, Jr, First`, or a mapping of a name's parts. */
function person({ value }: Slot, config: Settings): Option.Option<CslName> {
  return Option.orElse(Option.flatMap(scalar({ value }, config), readPerson), () =>
    Option.flatMap(decodePerson(value), (parts) =>
      readCslName(
        Record.fromEntries([
          ...entry("family", scalar({ value: parts.name }, config)),
          ...entry("given", scalar({ value: parts["given-name"] }, config)),
          ...entry("non-dropping-particle", scalar({ value: parts.prefix }, config)),
          ...entry("suffix", scalar({ value: parts.suffix }, config)),
        ]),
      ),
    ),
  );
}

/** Reads a person or a list of them. */
const persons = (slot: Slot, config: Settings): readonly CslName[] =>
  Array.getSomes(Array.map(many(slot, config.maxAuthors), (item) => person(item, config)));

/** A name list as JSON, or `None` when it is empty. */
const namesJson = (names: readonly CslName[]): Option.Option<Schema.Json> =>
  Array.isReadonlyArrayNonEmpty(names) ? decodeJson(names) : Option.none();

/** A date field as JSON. */
const dateJson = ({ value }: Slot): Option.Option<Schema.Json> =>
  Option.flatMap(Option.flatMap(decodeText(value), readDate), decodeJson);

/** One `affiliated` group. */
interface Affiliation {
  readonly role: string;
  readonly names: readonly CslName[];
}

/** An entry's `affiliated` groups. */
const affiliations = (self: Entry, config: Settings): readonly Affiliation[] =>
  Array.getSomes(
    Array.map(many({ value: self.fields.affiliated }, MAX_ROLES), ({ value }) =>
      Option.flatMap(decodeAffiliated(value), (group) =>
        Option.map(scalar({ value: group.role }, config), (role) => ({
          role,
          names: persons({ value: group.names }, config),
        })),
      ),
    ),
  );

/** The names of every group whose role fills `variable`. */
const inRole = (groups: readonly Affiliation[], variable: RoleVariable): readonly CslName[] =>
  Array.flatMap(groups, ({ role, names }) =>
    Option.contains(roleVariable(role), variable) ? names : [],
  );

/** A publisher's name and place. */
interface Publisher {
  readonly name: Option.Option<string>;
  readonly place: Option.Option<string>;
}

/** Reads a publisher: a formattable string, or a mapping of its name and location. */
function publisherOf(self: Entry, config: Settings): Publisher {
  const value = self.fields.publisher;
  return Option.match(decodePublisher(value), {
    onNone: () => ({ name: formatted({ value }, config).text, place: Option.none() }),
    onSome: (parts) => ({
      name: formatted({ value: parts.name }, config).text,
      place: formatted({ value: parts.location }, config).text,
    }),
  });
}

/** An entry's serial numbers by scheme, in lower case; a bare one is `serial`. */
function serialsOf(self: Entry, config: Settings): HashMap.HashMap<string, string> {
  const value = self.fields["serial-number"];
  return Option.match(scalar({ value }, config), {
    onSome: (serial) => HashMap.make(["serial", serial]),
    onNone: () =>
      HashMap.fromIterable(
        Array.getSomes(
          Array.map(
            Record.toEntries(Option.getOrElse(decodeSerials(value), () => ({}))).slice(
              0,
              MAX_SERIALS,
            ),
            ([scheme, serial]) =>
              Option.map(
                scheme.toLowerCase() === "arxiv" && Predicate.isNumber(serial)
                  ? Option.some(arxivText(serial))
                  : scalar({ value: serial }, config),
                (text) => [scheme.toLowerCase(), text] as const,
              ),
          ),
        ),
      ),
  });
}

/**
 * An arXiv number YAML read as a decimal, with the zeros that lost: the part
 * before the point has four digits, the part after it four until 2014 and five since.
 */
function arxivText(value: number): string {
  const [month = "", number = ""] = String(value).split(".");
  return `${month.padStart(4, "0")}.${number.padEnd(value >= 1501 ? 5 : 4, "0")}`;
}

/** The schemes with a CSL variable, whether a container's number is also the entry's, and the decoder. */
const SCHEMES: ReadonlyArray<
  readonly [
    scheme: string,
    variable: string,
    isInherited: boolean,
    decode: (raw: string) => Option.Option<string>,
  ]
> = [
  ["isbn", "ISBN", true, decodeIsbn],
  ["issn", "ISSN", true, decodeIssn],
  ["doi", "DOI", false, decodeDoi],
  ["pmid", "PMID", false, decodePmid],
  ["pmcid", "PMCID", false, decodePmcid],
];

/** What an entry's serial numbers fill. */
interface Serials {
  readonly variables: ReadonlyArray<readonly [string, Schema.Json]>;
  readonly arxiv: Option.Option<Arxiv>;
  /** The numbers with no slot: other schemes, and identifiers that are not valid. */
  readonly rest: Schema.JsonObject;
}

/** Sorts an entry's serial numbers, an ISBN or ISSN its container's where it has none. */
function sortSerials(
  own: HashMap.HashMap<string, string>,
  container: HashMap.HashMap<string, string>,
): Serials {
  const arxiv = Option.flatMap(HashMap.get(own, "arxiv"), decodeArxiv);
  const proven = Array.map(SCHEMES, ([scheme, variable, isInherited, decode]) => {
    const value = Option.flatMap(HashMap.get(own, scheme), decode);
    const above = isInherited
      ? Option.flatMap(HashMap.get(container, scheme), decode)
      : Option.none<string>();
    return { scheme, variable, value, above };
  });
  const placed = HashSet.fromIterable([
    "serial",
    "version",
    ...Array.map(Option.toArray(arxiv), () => "arxiv"),
    ...Array.flatMap(proven, ({ scheme, value }) => (Option.isSome(value) ? [scheme] : [])),
  ]);
  return {
    variables: [
      ...entry("number", HashMap.get(own, "serial")),
      ...entry("version", HashMap.get(own, "version")),
      ...Array.flatMap(proven, ({ variable, value, above }) =>
        entry(
          variable,
          Option.orElse(value, () => above),
        ),
      ),
    ],
    arxiv,
    rest: Record.fromEntries(
      HashMap.toEntries(HashMap.filter(own, (_, scheme) => !HashSet.has(placed, scheme))),
    ),
  };
}

/** A parent that has no CSL variables, as the text of its own fields. */
function parentJson(parent: Entry, config: Settings): Schema.JsonObject {
  const { fields } = parent;
  return Record.fromEntries([
    ["type", parent.type] as const,
    ...entry("title", formatted({ value: fields.title }, config).text),
    ...entry("author", namesJson(persons({ value: fields.author }, config))),
    ...entry("editor", namesJson(persons({ value: fields.editor }, config))),
    ...entry("date", scalar({ value: fields.date }, config)),
    ...entry("publisher", publisherOf(parent, config).name),
    ...entry("organization", formatted({ value: fields.organization }, config).text),
    ...entry("location", formatted({ value: fields.location }, config).text),
    ...entry("volume", scalar({ value: fields.volume }, config)),
    ...entry("issue", scalar({ value: fields.issue }, config)),
    ...entry("archive", formatted({ value: fields.archive }, config).text),
    ...entry("archive-location", formatted({ value: fields["archive-location"] }, config).text),
    ...entry("url", urlOf(parent, config).value),
    ...entry("runtime", scalar({ value: fields.runtime }, config)),
  ]);
}

/** A URL and when it was visited. */
interface VisitedUrl {
  readonly value: Option.Option<string>;
  readonly accessed: Option.Option<Schema.Json>;
}

/** Reads a URL: a string, or a mapping with the date of the last visit. */
function urlOf(self: Entry, config: Settings): VisitedUrl {
  const value = self.fields.url;
  return Option.match(decodeUrl(value), {
    onNone: () => ({ value: scalar({ value }, config), accessed: Option.none() }),
    onSome: (url) => ({
      value: scalar({ value: url.value }, config),
      accessed: dateJson({ value: url.date }),
    }),
  });
}

/** `extra` entries for what CSL has no variable for. */
function extraOf(
  self: Entry,
  family: Family,
  serials: Schema.JsonObject,
  config: Settings,
): Schema.JsonObject {
  const roles = Array.filterMap(affiliations(self, config), ({ role, names }) =>
    Option.isNone(roleVariable(role)) && Array.isReadonlyArrayNonEmpty(names)
      ? Result.succeed({ role, names })
      : Result.failVoid,
  );
  const parents = Array.map(family.others, (parent) => parentJson(parent, config));
  return Record.fromEntries([
    ...entry(
      "hayagriva.serial-number",
      Record.isEmptyRecord(serials) ? Option.none() : Option.some(serials),
    ),
    ...entry("hayagriva.time-range", scalar({ value: self.fields["time-range"] }, config)),
    ...entry(
      "hayagriva.affiliated",
      Array.isReadonlyArrayNonEmpty(roles) ? decodeJson(roles) : Option.none(),
    ),
    ...entry(
      "hayagriva.parents",
      Array.isReadonlyArrayNonEmpty(parents) ? Option.some(parents) : Option.none(),
    ),
  ]);
}

/** Reads one entry into a record. */
function readEntry(key: string, self: Entry, config: Settings): BiblioRecord {
  const { fields } = self;
  const family = familyOf(self);
  const { container, collection, event, source, original } = family;
  const lineage = [self, ...Option.toArray(container)];
  const type = cslType(self.type, family.types);

  /** The first value an entry of `from` has. */
  const first = <A>(
    from: readonly Entry[],
    read: (one: Entry) => Option.Option<A>,
  ): Option.Option<A> => Option.firstSomeOf(Array.map(from, read));
  /** A field of the entry, else of its container. */
  const inherited = (name: keyof Fields) =>
    first(lineage, (one) => scalar({ value: one.fields[name] }, config));
  const inheritedText = (name: keyof Fields) =>
    first(lineage, (one) => formatted({ value: one.fields[name] }, config).text);
  /** A formattable field of one parent. */
  const textOf = (parent: Option.Option<Entry>, name: keyof Fields) =>
    Option.flatMap(parent, (one) => formatted({ value: one.fields[name] }, config).text);
  const scalarOf = (parent: Option.Option<Entry>, name: keyof Fields) =>
    Option.flatMap(parent, (one) => scalar({ value: one.fields[name] }, config));
  const dateOf = (parent: Option.Option<Entry>) =>
    Option.flatMap(parent, (one) => dateJson({ value: one.fields.date }));
  const namesOf = (parent: Option.Option<Entry>, name: "author" | "editor") =>
    Option.flatMap(parent, (one) => namesJson(persons({ value: one.fields[name] }, config)));

  const own = Option.some(self);
  const title = formatted({ value: fields.title }, config);
  const containerTitle = Option.map(container, (one) =>
    formatted({ value: one.fields.title }, config),
  );
  const publishers = Array.map(lineage, (one) => publisherOf(one, config));
  const originalPublisher = Option.map(original, (one) => publisherOf(one, config));
  const organization = textOf(own, "organization");
  const isInstitutional = type === "thesis" || type === "report";
  const publisher = Option.firstSomeOf([
    ...Array.map(publishers, ({ name }) => name),
    Option.filter(organization, () => isInstitutional),
  ]);
  // An event's location is where it took place; otherwise a bare location is most often the publisher's.
  const isEvent = type === "event" || type === "performance";
  const location = inheritedText("location");
  const urls = Array.map([self, ...Option.toArray(container), ...Option.toArray(source)], (one) =>
    urlOf(one, config),
  );
  const url = Array.findFirst(urls, ({ value }) => Option.isSome(value));
  const groups = Array.map(lineage, (one) => affiliations(one, config));
  const serials = sortSerials(
    serialsOf(self, config),
    Option.match(container, {
      onNone: HashMap.empty<string, string>,
      onSome: (one) => serialsOf(one, config),
    }),
  );

  const item = Record.fromEntries([
    ["type", type] as const,
    ["id", key] as const,
    ["citation-key", key] as const,
    ...entry("title", title.text),
    ...entry("title-short", title.short),
    ...entry(
      "container-title",
      Option.flatMap(containerTitle, ({ text }) => text),
    ),
    ...entry(
      "container-title-short",
      Option.flatMap(containerTitle, ({ short }) => short),
    ),
    ...entry("collection-title", textOf(collection, "title")),
    ...entry("collection-number", scalarOf(collection, "volume")),
    ...entry("event-title", textOf(event, "title")),
    ...entry(
      "event-place",
      Option.orElse(textOf(event, "location"), () => Option.filter(location, () => isEvent)),
    ),
    ...entry("source", textOf(source, "title")),
    ...entry("original-title", textOf(original, "title")),
    ...entry(
      "original-publisher",
      Option.flatMap(originalPublisher, ({ name }) => name),
    ),
    ...entry(
      "original-publisher-place",
      Option.flatMap(originalPublisher, ({ place }) => place),
    ),
    ...entry("publisher", publisher),
    ...entry(
      "publisher-place",
      Option.firstSomeOf([
        ...Array.map(publishers, ({ place }) => place),
        Option.filter(location, () => !isEvent),
      ]),
    ),
    ...entry(
      "authority",
      Option.filter(organization, () => !Equal.equals(publisher, organization)),
    ),
    ...entry("abstract", textOf(own, "abstract")),
    ...entry("genre", inheritedText("genre")),
    ...entry("note", textOf(own, "note")),
    ...entry("call-number", textOf(own, "call-number")),
    ...entry("archive", inheritedText("archive")),
    ...entry("archive-place", inheritedText("archive-location")),
    ...entry(
      "volume",
      Option.orElse(scalarOf(container, "volume"), () => scalarOf(own, "volume")),
    ),
    ...entry("issue", inherited("issue")),
    ...entry("edition", inherited("edition")),
    ...entry("language", inherited("language")),
    ...entry("number-of-volumes", inherited("volume-total")),
    ...entry("chapter-number", scalarOf(own, "chapter")),
    ...entry("page", scalarOf(own, "page-range")),
    ...entry("number-of-pages", scalarOf(own, "page-total")),
    ...entry("dimensions", scalarOf(own, "runtime")),
    ...serials.variables,
    ...entry(
      "URL",
      Option.flatMap(url, ({ value }) => value),
    ),
    ...entry(
      "accessed",
      Option.flatMap(url, ({ accessed }) => accessed),
    ),
    ...entry(
      "issued",
      Option.orElse(dateOf(own), () => dateOf(container)),
    ),
    ...entry("event-date", dateOf(event)),
    ...entry("original-date", dateOf(original)),
    ...entry("author", namesOf(own, "author")),
    ...entry(
      "editor",
      Option.orElse(namesOf(own, "editor"), () => namesOf(container, "editor")),
    ),
    ...entry("container-author", namesOf(container, "author")),
    ...entry("collection-editor", namesOf(collection, "editor")),
    ...entry("original-author", namesOf(original, "author")),
    ...Array.flatMap(ROLES, ([, variable]) =>
      entry(
        variable,
        Option.firstSomeOf(Array.map(groups, (group) => namesJson(inRole(group, variable)))),
      ),
    ),
  ]);
  const record = fromCslJson(item, config);
  const extra = extraOf(self, family, serials.rest, config);
  const result: BiblioRecord = {
    ...record,
    identifiers: Option.match(serials.arxiv, {
      onNone: () => record.identifiers,
      onSome: (arxiv) => ({ ...record.identifiers, arxiv }),
    }),
    provenance: { source: "hayagriva" },
  };
  return Record.isEmptyRecord(extra) ? result : { ...result, extra: { ...record.extra, ...extra } };
}

/**
 * Reads one top-level entry: `malformed` when it is not a mapping.
 *
 * @category internal
 * @since 0.6.0
 */
export const entryOutcome = (key: string, slot: Slot, config: Settings): ParseOutcome =>
  Option.match(decodeFields(slot.value), {
    onNone: () => skipped("malformed"),
    onSome: (fields) => underPolicy(readEntry(key, typed(fields, "misc"), config), config),
  });
