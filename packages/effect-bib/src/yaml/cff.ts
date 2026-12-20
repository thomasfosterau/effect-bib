/**
 * Citation File Format 1.2.0 (`CITATION.cff`), read with full YAML through
 * `effect/encoding/Yaml` and written as block YAML. This module is behind the
 * `./yaml` entry point so the root entry never loads the experimental decoder.
 *
 * @module effect-bib/yaml/cff
 * @since 0.4.0
 */

// The experimental Yaml module is this entry point's reason to exist; CI pins a tested effect minor.
// @effect-diagnostics experimentalApiUsage:off
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import * as Schema from "effect/Schema";
import * as Yaml from "effect/encoding/Yaml";
import { decodeDoi } from "../identifiers.ts";
import {
  capped,
  endOutcomes,
  type ParseOptions,
  type ParseOutcome,
  type Settings,
  settings,
  withinInputCap,
} from "../read/shared.ts";
import {
  type BiblioRecord,
  type CslItemType,
  type CslName,
  fromCslJson,
  sanitiseText,
  sanitiseYear,
} from "../record.ts";
import { stripCslMarkup } from "../render/markup.ts";
import { writeYamlMapping } from "../yaml.ts";

/** A CFF work with every upstream member still untrusted. */
const CffWork = Schema.Struct({
  abstract: Schema.optional(Schema.Unknown),
  authors: Schema.optional(Schema.Unknown),
  "date-published": Schema.optional(Schema.Unknown),
  "date-released": Schema.optional(Schema.Unknown),
  doi: Schema.optional(Schema.Unknown),
  editors: Schema.optional(Schema.Unknown),
  identifiers: Schema.optional(Schema.Unknown),
  isbn: Schema.optional(Schema.Unknown),
  issue: Schema.optional(Schema.Unknown),
  issn: Schema.optional(Schema.Unknown),
  journal: Schema.optional(Schema.Unknown),
  keywords: Schema.optional(Schema.Unknown),
  license: Schema.optional(Schema.Unknown),
  pages: Schema.optional(Schema.Unknown),
  publisher: Schema.optional(Schema.Unknown),
  "repository-code": Schema.optional(Schema.Unknown),
  title: Schema.optional(Schema.Unknown),
  type: Schema.optional(Schema.Unknown),
  url: Schema.optional(Schema.Unknown),
  version: Schema.optional(Schema.Unknown),
  volume: Schema.optional(Schema.Unknown),
  year: Schema.optional(Schema.Unknown),
});

type CffWork = typeof CffWork.Type;

/** A CFF root, adding citation redirection and references to a work. */
const CffRoot = Schema.Struct({
  ...CffWork.fields,
  "cff-version": Schema.optional(Schema.Unknown),
  message: Schema.optional(Schema.Unknown),
  "preferred-citation": Schema.optional(Schema.Unknown),
  references: Schema.optional(Schema.Unknown),
});

type CffRoot = typeof CffRoot.Type;

/** A CFF person or entity author, with every member still untrusted. */
const CffAuthor = Schema.Struct({
  "family-names": Schema.optional(Schema.Unknown),
  "given-names": Schema.optional(Schema.Unknown),
  name: Schema.optional(Schema.Unknown),
  "name-particle": Schema.optional(Schema.Unknown),
  "name-suffix": Schema.optional(Schema.Unknown),
  orcid: Schema.optional(Schema.Unknown),
});

type CffAuthor = typeof CffAuthor.Type;

/** A CFF identifier, with every member still untrusted. */
const CffIdentifier = Schema.Struct({
  type: Schema.optional(Schema.Unknown),
  value: Schema.optional(Schema.Unknown),
});

type CffIdentifier = typeof CffIdentifier.Type;

const decodeRoot = Schema.decodeUnknownOption(CffRoot);
const decodeWork = Schema.decodeUnknownOption(CffWork);
const decodeAuthor = Schema.decodeUnknownOption(CffAuthor);
const decodeIdentifier = Schema.decodeUnknownOption(CffIdentifier);
const decodeArray = Schema.decodeUnknownOption(Schema.Array(Schema.Unknown));
const decodeText = Schema.decodeUnknownOption(Schema.Union([Schema.String, Schema.Finite]));
const decodeString = Schema.decodeUnknownOption(Schema.String);

/** A sanitised string or finite number from an upstream field. */
function cleanText(
  value: Option.Option<string | number>,
  maxLength: number,
): Option.Option<string> {
  return Option.flatMap(value, (text) => sanitiseText(String(text), maxLength));
}

/** One defined JSON object entry, or no entries. */
function entry(
  key: string,
  value: Option.Option<Schema.Json>,
): Array<readonly [string, Schema.Json]> {
  return Arr.fromOption(Option.map(value, (json) => [key, json] as const));
}

/** One sanitised text entry, or no entries. */
function textEntry(
  key: string,
  value: Option.Option<string | number>,
  maxLength: number,
): Array<readonly [string, Schema.Json]> {
  return entry(key, cleanText(value, maxLength));
}

/** CFF work/reference types mapped to CSL, with unlisted types left to the caller's fallback. */
const CFF_TYPES = HashMap.fromIterable<string, CslItemType>([
  ["article", "article"],
  ["book", "book"],
  ["chapter", "chapter"],
  ["conference", "event"],
  ["conference-paper", "paper-conference"],
  ["data", "dataset"],
  ["dataset", "dataset"],
  ["generic", "document"],
  ["inproceedings", "paper-conference"],
  ["manual", "document"],
  ["masters-thesis", "thesis"],
  ["misc", "document"],
  ["online", "webpage"],
  ["phdthesis", "thesis"],
  ["report", "report"],
  ["software", "software"],
  ["techreport", "report"],
  ["thesis", "thesis"],
  ["unpublished", "manuscript"],
  ["webpage", "webpage"],
]);

/** A work's declared type, or `fallback` when absent or unknown. */
function workType(work: CffWork, fallback: CslItemType, maxLength: number): CslItemType {
  return Option.getOrElse(
    Option.flatMap(cleanText(decodeText(work.type), maxLength), (type) =>
      HashMap.get(CFF_TYPES, type.toLowerCase()),
    ),
    () => fallback,
  );
}

/** A CFF person or entity as a CSL name object. */
function authorJson(author: CffAuthor, maxLength: number): Option.Option<Schema.JsonObject> {
  const orcid = textEntry("orcid", decodeText(author.orcid), maxLength);
  const literal = textEntry("literal", decodeText(author.name), maxLength);
  if (Arr.isReadonlyArrayNonEmpty(literal)) {
    return Option.some(R.fromEntries([...literal, ...orcid]));
  }
  const person = [
    ...textEntry("family", decodeText(author["family-names"]), maxLength),
    ...textEntry("given", decodeText(author["given-names"]), maxLength),
    ...textEntry("non-dropping-particle", decodeText(author["name-particle"]), maxLength),
    ...textEntry("suffix", decodeText(author["name-suffix"]), maxLength),
  ];
  return Arr.isReadonlyArrayNonEmpty(person)
    ? Option.some(R.fromEntries([...person, ...orcid]))
    : Option.none();
}

/** A bounded CFF author list as CSL name objects. */
function authorList(
  value: Option.Option<readonly unknown[]>,
  config: Settings,
): Option.Option<Schema.JsonArray> {
  const authors = Arr.getSomes(
    Arr.map(Option.getOrElse(value, () => []).slice(0, config.maxAuthors), (author) =>
      Option.flatMap(decodeAuthor(author), (decoded) => authorJson(decoded, config.maxFieldLength)),
    ),
  );
  return Arr.isReadonlyArrayNonEmpty(authors) ? Option.some(authors) : Option.none();
}

interface Identifier {
  readonly kind: string;
  readonly value: string;
}

/** One typed CFF identifier, dropping malformed entries. */
function identifier(value: CffIdentifier, maxLength: number): Option.Option<Identifier> {
  const kind = cleanText(decodeText(value.type), maxLength);
  const identifierValue = cleanText(decodeText(value.value), maxLength);
  return Option.flatMap(kind, (kindValue) =>
    Option.map(identifierValue, (text) => ({ kind: kindValue.toLowerCase(), value: text })),
  );
}

/** The valid identifiers of a work, in document order. */
function identifiers(work: CffWork, maxLength: number): Identifier[] {
  return Arr.getSomes(
    Arr.map(
      Option.getOrElse(decodeArray(work.identifiers), () => []),
      (value) =>
        Option.flatMap(decodeIdentifier(value), (decoded) => identifier(decoded, maxLength)),
    ),
  );
}

/** The identifier values of `kind`, in document order. */
function identifierValues(values: readonly Identifier[], kind: string): string[] {
  return Arr.getSomes(
    Arr.map(values, (value) => (value.kind === kind ? Option.some(value.value) : Option.none())),
  );
}

/** A scalar or list of scalars joined with `separator`. */
function stringList(
  list: Option.Option<readonly unknown[]>,
  scalar: Option.Option<string | number>,
  maxLength: number,
  separator: string,
): Option.Option<string> {
  if (Option.isNone(list)) return cleanText(scalar, maxLength);
  const values = Arr.getSomes(
    Arr.map(list.value, (item) => cleanText(decodeText(item), maxLength)),
  );
  return Arr.isReadonlyArrayNonEmpty(values) ? Option.some(values.join(separator)) : Option.none();
}

/** A CFF ISO date or year as a CSL issued date. */
function issuedDate(work: CffWork, maxLength: number): Option.Option<Schema.JsonObject> {
  const released = Option.firstSomeOf([
    cleanText(decodeText(work["date-released"]), maxLength),
    cleanText(decodeText(work["date-published"]), maxLength),
  ]);
  if (Option.isSome(released)) {
    const match = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(released.value);
    if (match?.[1] !== undefined) {
      const year = sanitiseYear(Number(match[1]));
      const month = match[2] === undefined ? undefined : Number(match[2]);
      const day = match[3] === undefined ? undefined : Number(match[3]);
      const validMonth = month === undefined || (month >= 1 && month <= 12);
      const validDay = day === undefined || (day >= 1 && day <= 31);
      if (Option.isSome(year) && validMonth && validDay) {
        const parts = [
          year.value,
          ...(month === undefined ? [] : [month]),
          ...(day === undefined ? [] : [day]),
        ];
        return Option.some({ "date-parts": [parts] });
      }
    }
  }
  const year = Option.flatMap(cleanText(decodeText(work.year), maxLength), (value) =>
    sanitiseYear(value),
  );
  return Option.map(year, (value) => ({ "date-parts": [[value]] }));
}

/** Extra CFF metadata that has no separate bibliographic-record slot. */
interface ExtraEntry {
  readonly key: string;
  readonly value: Option.Option<string>;
}

/** Reads one work into a record, preserving repository and message metadata in `extra`. */
function readWork(
  work: CffWork,
  fallback: CslItemType,
  config: Settings,
  extra: readonly ExtraEntry[],
): BiblioRecord {
  const ids = identifiers(work, config.maxFieldLength);
  const repository = cleanText(decodeText(work["repository-code"]), config.maxFieldLength);
  const doi = Arr.findFirst(
    [
      ...Option.toArray(cleanText(decodeText(work.doi), config.maxFieldLength)),
      ...identifierValues(ids, "doi"),
    ],
    (value) => Option.isSome(decodeDoi(value)),
  );
  const url = Option.firstSomeOf([
    cleanText(decodeText(work.url), config.maxFieldLength),
    Arr.head(identifierValues(ids, "url")),
    repository,
  ]);
  const item = R.fromEntries([
    ...textEntry(
      "type",
      Option.some(workType(work, fallback, config.maxFieldLength)),
      config.maxFieldLength,
    ),
    ...textEntry("title", decodeText(work.title), config.maxFieldLength),
    ...textEntry("version", decodeText(work.version), config.maxFieldLength),
    ...textEntry("abstract", decodeText(work.abstract), config.maxFieldLength),
    ...textEntry("DOI", doi, config.maxFieldLength),
    ...textEntry("URL", url, config.maxFieldLength),
    ...textEntry(
      "license",
      stringList(
        decodeArray(work.license),
        decodeText(work.license),
        config.maxFieldLength,
        " OR ",
      ),
      config.maxFieldLength,
    ),
    ...textEntry(
      "keyword",
      stringList(
        decodeArray(work.keywords),
        decodeText(work.keywords),
        config.maxFieldLength,
        ", ",
      ),
      config.maxFieldLength,
    ),
    ...textEntry("container-title", decodeText(work.journal), config.maxFieldLength),
    ...textEntry("volume", decodeText(work.volume), config.maxFieldLength),
    ...textEntry("issue", decodeText(work.issue), config.maxFieldLength),
    ...textEntry("page", decodeText(work.pages), config.maxFieldLength),
    ...textEntry("publisher", decodeText(work.publisher), config.maxFieldLength),
    ...textEntry("ISBN", decodeText(work.isbn), config.maxFieldLength),
    ...textEntry("ISSN", decodeText(work.issn), config.maxFieldLength),
    ...entry("author", authorList(decodeArray(work.authors), config)),
    ...entry("editor", authorList(decodeArray(work.editors), config)),
    ...entry("issued", issuedDate(work, config.maxFieldLength)),
  ]);
  const record = fromCslJson(item, config);
  const preserved = R.fromEntries(
    Arr.getSomes(
      Arr.map([...extra, { key: "cff.repository-code", value: repository }], ({ key, value }) =>
        Option.map(value, (text) => [key, text] as const),
      ),
    ),
  );
  return {
    ...record,
    provenance: { source: "cff" },
    ...(!R.isEmptyRecord(preserved) ? { extra: { ...record.extra, ...preserved } } : {}),
  };
}

/** Applies the shared import policy to one CFF work. */
function workOutcome(
  work: CffWork,
  fallback: CslItemType,
  config: Settings,
  extra: readonly ExtraEntry[],
): ParseOutcome {
  const record = readWork(work, fallback, config, extra);
  if (!config.lenient && record.title === undefined) {
    return { outcome: "skipped", reason: "no-title" };
  }
  if (
    !config.lenient &&
    record.identifiers.isbn === undefined &&
    record.identifiers.doi === undefined
  ) {
    return { outcome: "skipped", reason: "no-identifier" };
  }
  return { outcome: "parsed", record };
}

interface WorkInput {
  readonly work: Option.Option<CffWork>;
  readonly fallback: CslItemType;
  readonly preferred: boolean;
  readonly extra: readonly ExtraEntry[];
}

/** One root, preferred citation, or reference input. */
const workInput = (
  work: Option.Option<CffWork>,
  fallback: CslItemType,
  preferred = false,
  extra: readonly ExtraEntry[] = [],
): WorkInput => ({ work, fallback, preferred, extra });

/**
 * Parses a Citation File Format 1.2.0 document into its root work, optional
 * preferred citation, and references, in that order. The preferred citation's
 * parsed outcome alone carries `preferred: true`. Types, title, authors and
 * editors, version, release/publication dates, DOI and URL identifiers,
 * repository-code, license, abstract, keywords, and common reference fields
 * map to the bibliographic record. Other CFF keys and identifier descriptions
 * are dropped; repository-code and the root message survive in `extra`.
 *
 * The reader is total and bounded by `ParseOptions`: malformed YAML or an
 * unsupported/missing `cff-version` is one `malformed` outcome, bad fields are
 * dropped individually, and the record cap adds one `truncated` outcome. In
 * the default `import` mode the usual title and ISBN/DOI policy applies; use
 * `mode: "lenient"` for software described only by a URL or repository.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import { parseCff } from "@thomasfosterau/effect-bib/yaml"
 *
 * const [outcome] = parseCff([
 *   "cff-version: 1.2.0",
 *   "message: Cite this software",
 *   "title: My Research Software",
 *   "authors:",
 *   "  - family-names: Druskat",
 *   "    given-names: Stephan",
 *   "repository-code: https://github.com/example/project",
 * ].join("\n"), { mode: "lenient" })
 *
 * assert.strictEqual(outcome.outcome === "parsed" ? outcome.record.type : undefined, "software")
 * assert.strictEqual(outcome.outcome === "parsed" ? outcome.record.author?.[0]?.family : undefined, "Druskat")
 * ```
 *
 * @since 0.4.0
 */
export function parseCff(content: string, options: ParseOptions = {}): ParseOutcome[] {
  return withinInputCap(content, settings(options), (input, config) => {
    const parsed = Effect.runSync(
      Effect.option(
        Effect.try({
          try: () => Yaml.parse(input),
          catch: () => "malformed",
        }),
      ),
    );
    const root = Option.flatMap(parsed, decodeRoot);
    if (Option.isNone(root)) return [{ outcome: "skipped", reason: "malformed" }];
    const version = cleanText(decodeText(root.value["cff-version"]), config.maxFieldLength);
    if (!Option.contains(version, "1.2.0")) {
      return [{ outcome: "skipped", reason: "malformed" }];
    }
    const message = cleanText(decodeText(root.value.message), config.maxFieldLength);
    const preferred =
      root.value["preferred-citation"] === undefined
        ? []
        : [workInput(decodeWork(root.value["preferred-citation"]), "document", true)];
    const references: WorkInput[] =
      root.value.references === undefined
        ? []
        : Option.match(decodeArray(root.value.references), {
            onNone: () => [workInput(Option.none(), "document")],
            onSome: (values) =>
              Arr.map(values, (value) => workInput(decodeWork(value), "document")),
          });
    const all = [
      workInput(Option.some(root.value), "software", false, [
        { key: "cff.message", value: message },
      ]),
      ...preferred,
      ...references,
    ];
    const [works, truncated] = capped(all, config);
    const outcomes = Arr.map(works, (input): ParseOutcome => {
      const outcome = Option.match(input.work, {
        onNone: (): ParseOutcome => ({ outcome: "skipped", reason: "malformed" }),
        onSome: (work) => workOutcome(work, input.fallback, config, input.extra),
      });
      return input.preferred && outcome.outcome === "parsed"
        ? { ...outcome, preferred: true }
        : outcome;
    });
    return endOutcomes(outcomes, truncated);
  });
}

/**
 * Options for {@link toCff}.
 *
 * @since 0.4.0
 */
export interface CffWriteOptions {
  readonly message?: string;
}

/** The default citation instruction required by CFF. */
const DEFAULT_MESSAGE =
  "If you use this software, please cite it using the metadata from this file.";

/** A string stored in a record's CFF passthrough metadata. */
function extraText(record: BiblioRecord, key: string): Option.Option<string> {
  return Option.flatMap(Option.fromUndefinedOr(record.extra?.[key]), decodeString);
}

/** Plain, bounded writer text with CSL markup removed. */
function writerText(value: Option.Option<string>): Option.Option<string> {
  return Option.flatMap(value, (text) => sanitiseText(stripCslMarkup(text)));
}

/** One CFF author object, or `None` when the CSL name has no usable name. */
function writeAuthor(name: CslName): Option.Option<Schema.JsonObject> {
  const orcid =
    name.orcid === undefined ? [] : [["orcid", `https://orcid.org/${name.orcid}`] as const];
  if (name.literal !== undefined) {
    const literal = writerText(Option.some(name.literal));
    return Option.map(literal, (value) => R.fromEntries([["name", value] as const, ...orcid]));
  }
  const fields = [
    ...entry("family-names", writerText(Option.fromUndefinedOr(name.family))),
    ...entry("given-names", writerText(Option.fromUndefinedOr(name.given))),
    ...entry(
      "name-particle",
      writerText(
        Option.fromUndefinedOr(name["non-dropping-particle"] ?? name["dropping-particle"]),
      ),
    ),
    ...entry("name-suffix", writerText(Option.fromUndefinedOr(name.suffix))),
  ];
  return Arr.isReadonlyArrayNonEmpty(fields)
    ? Option.some(R.fromEntries([...fields, ...orcid]))
    : Option.none();
}

/** A CSL issued date as a CFF ISO date, when its parts fit that form. */
function writeDate(record: BiblioRecord): Option.Option<string> {
  const parts = record.issued?.["date-parts"]?.[0];
  const year = Option.flatMap(Option.fromUndefinedOr(parts?.[0]), sanitiseYear);
  if (Option.isNone(year)) return Option.none();
  const month = parts?.[1];
  const day = parts?.[2];
  if (
    month === undefined ||
    day === undefined ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12 ||
    !Number.isInteger(day) ||
    day < 1 ||
    day > 31
  ) {
    return Option.none();
  }
  return Option.some(
    `${String(year.value).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
  );
}

/** A record as CFF YAML lines. */
function cffMapping(record: BiblioRecord, options: CffWriteOptions): Schema.JsonObject {
  const authors = Arr.getSomes(Arr.map(record.author ?? [], writeAuthor));
  const keywords = Arr.getSomes(
    Arr.map((record.keyword ?? "").split(/\s*[,;]\s*/), (keyword) =>
      writerText(Option.some(keyword)),
    ),
  );
  const license = writerText(Option.fromUndefinedOr(record.license));
  const licenseValues = Option.map(license, (value) => value.split(/\s+OR\s+/));
  const message = Option.firstSomeOf([
    writerText(Option.fromUndefinedOr(options.message)),
    writerText(extraText(record, "cff.message")),
    Option.some(DEFAULT_MESSAGE),
  ]);
  return R.fromEntries([
    ...entry("cff-version", Option.some("1.2.0")),
    ...entry("message", message),
    ...entry("title", writerText(Option.fromUndefinedOr(record.title))),
    ...entry("authors", Option.some(authors)),
    ...entry("type", Option.some(record.type === "dataset" ? "dataset" : "software")),
    ...entry("version", writerText(Option.fromUndefinedOr(record.version))),
    ...entry("date-released", writeDate(record)),
    ...entry("doi", writerText(Option.fromUndefinedOr(record.identifiers.doi))),
    ...entry("url", writerText(Option.fromUndefinedOr(record.URL))),
    ...entry("repository-code", writerText(extraText(record, "cff.repository-code"))),
    ...entry(
      "license",
      Option.map(licenseValues, (values) => (values.length === 1 ? (values[0] ?? "") : values)),
    ),
    ...entry("abstract", writerText(Option.fromUndefinedOr(record.abstract))),
    ...entry(
      "keywords",
      Arr.isReadonlyArrayNonEmpty(keywords) ? Option.some(keywords) : Option.none(),
    ),
  ]);
}

/**
 * Writes one software or dataset record as Citation File Format 1.2.0 YAML.
 * It emits the required `cff-version`, `message`, `title` and `authors`, plus
 * the mapped type, version, release date, DOI, URL, repository-code, SPDX
 * license, abstract and keywords that the record carries. Person and entity
 * names, name particles, suffixes and ORCIDs are written in CFF form. The
 * message option overrides the parsed/default message.
 *
 * CFF requires a nonempty title and at least one author, so a record without
 * either yields the empty string rather than an invalid document. Only a
 * complete ISO `YYYY-MM-DD` issued date is written; partial, literal and raw
 * dates are dropped. Other CSL fields, preferred citations and references are
 * not written. `url` and
 * `repository-code` are both emitted when both are known; they may differ.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import { fromCslJson } from "@thomasfosterau/effect-bib"
 * import { parseCff, toCff } from "@thomasfosterau/effect-bib/yaml"
 *
 * const record = fromCslJson({
 *   type: "software",
 *   title: "My Research Software",
 *   author: [{ family: "Druskat", given: "Stephan" }],
 *   version: "1.2.0",
 *   DOI: "10.5281/zenodo.123456",
 * })
 * const [outcome] = parseCff(toCff(record), { mode: "lenient" })
 * assert.strictEqual(outcome.outcome === "parsed" ? outcome.record.version : undefined, "1.2.0")
 * assert.strictEqual(outcome.outcome === "parsed" ? outcome.record.identifiers.doi : undefined, "10.5281/zenodo.123456")
 * ```
 *
 * @since 0.4.0
 */
export function toCff(record: BiblioRecord, options: CffWriteOptions = {}): string {
  const title = writerText(Option.fromUndefinedOr(record.title));
  const authors = Arr.getSomes(Arr.map(record.author ?? [], writeAuthor));
  if (Option.isNone(title) || Arr.isReadonlyArrayEmpty(authors)) return "";
  return `${writeYamlMapping(cffMapping(record, options)).join("\n")}\n`;
}

/**
 * The runtime schema for {@link YamlImportFormat}.
 *
 * @since 0.4.0
 */
export const YamlImportFormat = Schema.Literals(["cff"]);

/**
 * The YAML formats this entry reads.
 *
 * @since 0.4.0
 */
export type YamlImportFormat = typeof YamlImportFormat.Type;

/**
 * Parses `content` of a {@link YamlImportFormat} with its own reader.
 *
 * @since 0.4.0
 */
export function parseBibliographicYaml(
  content: string,
  format: YamlImportFormat,
  options: ParseOptions = {},
): ParseOutcome[] {
  return Match.value(format).pipe(
    Match.when("cff", () => parseCff(content, options)),
    Match.exhaustive,
  );
}

/**
 * Guesses the {@link YamlImportFormat} of `content` from a top-level
 * `cff-version:` key. Looks at the first 4 KB only; other YAML, including CSL
 * YAML's top-level `references:`, returns `Option.none()`.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import * as Option from "effect/Option"
 * import { detectYamlFormat } from "@thomasfosterau/effect-bib/yaml"
 *
 * assert.deepStrictEqual(detectYamlFormat("cff-version: 1.2.0\ntitle: T"), Option.some("cff"))
 * assert.deepStrictEqual(detectYamlFormat("references: []"), Option.none())
 * ```
 *
 * @since 0.4.0
 */
export function detectYamlFormat(content: string): Option.Option<YamlImportFormat> {
  const head = content.replace(/^﻿/, "").slice(0, 4096);
  return /^cff-version\s*:/m.test(head) ? Option.some("cff") : Option.none();
}
