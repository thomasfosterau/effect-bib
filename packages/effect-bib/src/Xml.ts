/**
 * The XML import formats: **EndNote XML** and **MODS** (the Library of
 * Congress's Metadata Object Description Schema), read with
 * `effect/encoding/Xml`. That module is experimental and outside the root
 * entry's stable set, which is why these parsers are the `./Xml` entry point.
 *
 * @module effect-bib/Xml
 * @since 0.3.0
 */

// The experimental Xml module is this entry point's reason to exist; CI pins a tested effect minor.
// @effect-diagnostics experimentalApiUsage:off
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as Xml from "effect/encoding/Xml";
import { decodeArxiv, decodeIsbn, decodeIssn, decodePmcid, decodePmid } from "./Identifiers.ts";
import {
  firstDecoded,
  type ParseOptions,
  type ParseOutcome,
  type Settings,
  settings,
  toOutcome,
  skipped,
} from "./read/shared.ts";
import { REFER_TYPES } from "./read/refer.ts";
import { risNames } from "./read/ris.ts";
import type { RawFields } from "./raw-fields.ts";
import { type CslItemType, type CslName, parsePersonName, readCslName } from "./Record.ts";

/**
 * The runtime schema for {@link XmlImportFormat}.
 *
 * @since 0.4.0
 */
export const XmlImportFormat = Schema.Literals(["endnote-xml", "mods"]);

/**
 * The XML formats the `./Xml` entry reads: `endnote-xml` (EndNote's
 * "XML" export) and `mods` (MODS 3.x, a `<modsCollection>` or one `<mods>`).
 *
 * @since 0.3.0
 */
export type XmlImportFormat = typeof XmlImportFormat.Type;

/** The most text one record element may hold, in UTF-16 code units; a larger one is `malformed`. */
const MAX_RECORD_SIZE = 1_000_000;

/** How deep the decoder lets elements nest; MODS needs about ten levels, EndNote fewer. */
const MAX_DEPTH = 64;

// ── Reading elements ──────────────────────────────────────────────────

/** What one decoding pass yields: the record elements read, and whether the document broke off. */
interface Read {
  readonly elements: ReadonlyArray<Xml.Element>;
  readonly broken: boolean;
}

/**
 * Collects the elements at `path`, at most `limit` of them. A document that
 * is not well-formed (or uses an entity, which the decoder never expands)
 * keeps the records completed before the fault and reports `broken`.
 */
const readElements = (
  content: string,
  path: ReadonlyArray<string>,
  limit: number,
): Effect.Effect<Read> =>
  Stream.make(content).pipe(
    Stream.pipeThroughChannel(Xml.decodeString({ maxDepth: MAX_DEPTH, namespaces: "strict" })),
    Stream.pipeThroughChannel(Xml.elements(path, { maxElementSize: MAX_RECORD_SIZE })),
    Stream.map(Option.some),
    Stream.orElseSucceed((): Option.Option<Xml.Element> => Option.none()),
    Stream.take(limit),
    Stream.runCollect,
    Effect.map((read) => ({
      elements: Array.getSomes(read),
      broken: Array.some(read, Option.isNone),
    })),
  );

/** An element's name without its namespace prefix. */
const localName = (element: Xml.Element): string =>
  element.localName ?? element.name.slice(element.name.indexOf(":") + 1);

/** The child elements of `element` named `name` (ignoring namespace prefixes). */
const kids = (element: Xml.Element, name: string): ReadonlyArray<Xml.Element> =>
  Array.filter(
    element.children,
    (child): child is Xml.Element => !Predicate.isString(child) && localName(child) === name,
  );

/** The elements reached from `element` down `path`, every branch followed. */
const descend = (element: Xml.Element, path: ReadonlyArray<string>): ReadonlyArray<Xml.Element> =>
  Array.reduce<string, ReadonlyArray<Xml.Element>>(path, Array.of(element), (found, name) =>
    Array.flatMap(found, (parent) => kids(parent, name)),
  );

/** All the character data under `element`, whitespace collapsed. */
const rawText = (element: Xml.Element): string =>
  Array.map(element.children, (child) => (Predicate.isString(child) ? child : rawText(child))).join(
    "",
  );

/** `element`'s text, trimmed and whitespace-collapsed, when it has any. */
const textOf = (element: Xml.Element): Option.Option<string> =>
  Option.liftPredicate(rawText(element).replace(/\s+/g, " ").trim(), String.isNonEmpty);

/** The texts of the elements down `path`, empties dropped. */
const texts = (element: Xml.Element, path: ReadonlyArray<string>): ReadonlyArray<string> =>
  Array.getSomes(Array.map(descend(element, path), textOf));

/** The first text down `path`. */
const text = (element: Xml.Element, path: ReadonlyArray<string>): Option.Option<string> =>
  Array.head(texts(element, path));

/** An attribute's value, trimmed and lower-cased. */
const attribute = (element: Xml.Element, name: string): Option.Option<string> =>
  Option.map(Record.get(element.attributes, name), (value) => value.trim().toLowerCase());

/** The four-digit year in a date string. */
const yearOf = (date: string): Option.Option<string> =>
  Option.fromNullishOr(/\d{4}/.exec(date)?.[0]);

/** The values a field holds, split where several identifiers share it (`0-06-231609-5 (pbk); 1234-5679`). */
const serialsOf = (values: ReadonlyArray<string>): ReadonlyArray<string> =>
  Array.flatMap(values, (value) => Array.filter(value.split(/[\s,;]+/), String.isNonEmpty));

// ── Shared front end ──────────────────────────────────────────────────

/**
 * Reads the record elements of one document into outcomes, within the
 * input and record caps: `too-large` over the input cap, a trailing
 * `truncated` past the record cap, a trailing `malformed` where the
 * document broke off.
 */
const parseXml = (
  content: string,
  options: ParseOptions,
  read: (content: string, limit: number) => Effect.Effect<Read>,
  outcome: (element: Xml.Element, config: Settings) => ParseOutcome,
): Effect.Effect<ParseOutcome[]> => {
  const config = settings(options);
  if (content.length > config.maxInputLength) {
    return Effect.succeed([skipped("too-large")]);
  }
  return Effect.map(read(content, config.maxRecords + 1), ({ elements, broken }) => {
    const outcomes = Array.map(elements.slice(0, config.maxRecords), (element) =>
      outcome(element, config),
    );
    const tail: ReadonlyArray<ParseOutcome> = [
      ...(elements.length > config.maxRecords ? [skipped("truncated")] : []),
      ...(broken && elements.length <= config.maxRecords ? [skipped("malformed")] : []),
    ];
    return [...outcomes, ...tail];
  });
};

/** No identifier the format does not carry. */
const NO_MEDICAL_IDS = {
  pmid: Option.none(),
  pmcid: Option.none(),
  arxiv: Option.none(),
} satisfies Pick<RawFields, "pmid" | "pmcid" | "arxiv">;

// ── EndNote XML ───────────────────────────────────────────────────────

/** Maps one EndNote `<record>` to a {@link ParseOutcome}. */
function endnoteOutcome(record: Xml.Element, config: Settings): ParseOutcome {
  const refType = Option.flatMap(Array.head(kids(record, "ref-type")), (element) =>
    attribute(element, "name"),
  );
  const edited = Option.contains(refType, "edited book");
  const authors = texts(record, ["contributors", "authors", "author"]);
  const secondary = texts(record, ["contributors", "secondary-authors", "author"]);
  const key = Option.firstSomeOf([text(record, ["label"]), text(record, ["rec-number"])]);
  const serials = serialsOf(texts(record, ["isbn"]));
  return toOutcome(
    {
      type: Option.flatMap(refType, (type) => HashMap.get(REFER_TYPES, type)),
      title: text(record, ["titles", "title"]),
      subtitle: Option.none(),
      year: Option.flatMap(text(record, ["dates", "year"]), yearOf),
      publisher: text(record, ["publisher"]),
      containerTitle: Option.firstSomeOf([
        text(record, ["titles", "secondary-title"]),
        text(record, ["periodical", "full-title"]),
      ]),
      volume: text(record, ["volume"]),
      issue: text(record, ["number"]),
      page: text(record, ["pages"]),
      isbn: firstDecoded(serials, decodeIsbn),
      issn: firstDecoded(serials, decodeIssn),
      doi: text(record, ["electronic-resource-num"]),
      ...NO_MEDICAL_IDS,
      id: key,
      citationKey: key,
      names: edited ? [] : risNames(authors, config.maxAuthors),
      editors: risNames(edited ? authors : secondary, config.maxAuthors),
    },
    "endnote-xml",
    config,
  );
}

/**
 * Parses an EndNote XML export (`<xml><records><record>…`) into per-record
 * {@link ParseOutcome}s. It maps `ref-type`'s `name` to the CSL type (the
 * same names as Refer's `%0`), `titles/title` to the title,
 * `contributors/authors` to the authors (the editors, for an Edited Book) and
 * `secondary-authors` to the editors, `titles/secondary-title` (or
 * `periodical/full-title`) to the container, `volume`, `number`, `pages`, the
 * year of `dates/year`, `publisher`, `isbn` to the ISBN and ISSN (EndNote
 * keeps both there), `electronic-resource-num` to the DOI, and `label` (or
 * `rec-number`) to the record's `id` and `citation-key`. Records are stamped
 * `provenance.source: "endnote-xml"` and carry no position.
 *
 * Never fails. A document that is not well-formed keeps the records before
 * the fault and ends with one `malformed` outcome; so does one that uses an
 * entity reference, which is never expanded. The input and record caps are
 * those of the root entry's parsers.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import * as Effect from "effect/Effect"
 * import { parseEndnoteXml } from "@thomasfosterau/effect-bib/Xml"
 *
 * const xml = `<xml><records><record>
 *   <ref-type name="Book">6</ref-type>
 *   <contributors><authors><author>Harari, Yuval Noah</author></authors></contributors>
 *   <titles><title>Sapiens</title></titles>
 *   <dates><year>2015</year></dates>
 *   <isbn>9780062316097</isbn>
 * </record></records></xml>`
 *
 * const [outcome] = Effect.runSync(parseEndnoteXml(xml))
 * assert.strictEqual(outcome.outcome === "parsed" ? outcome.record.title : undefined, "Sapiens")
 * ```
 *
 * @since 0.3.0
 */
export function parseEndnoteXml(
  content: string,
  options: ParseOptions = {},
): Effect.Effect<ParseOutcome[]> {
  return parseXml(
    content,
    options,
    (input, limit) => readElements(input, ["xml", "records", "record"], limit),
    endnoteOutcome,
  );
}

// ── MODS ──────────────────────────────────────────────────────────────

/** MODS `genre` terms → CSL item types. */
const MODS_GENRES = HashMap.fromIterable<string, CslItemType>([
  ["article", "article-journal"],
  ["journal article", "article-journal"],
  ["academic journal article", "article-journal"],
  ["magazine article", "article-magazine"],
  ["newspaper article", "article-newspaper"],
  ["book", "book"],
  ["book chapter", "chapter"],
  ["chapter", "chapter"],
  ["conference paper", "paper-conference"],
  ["conference publication", "paper-conference"],
  ["thesis", "thesis"],
  ["dissertation", "thesis"],
  ["report", "report"],
  ["technical report", "report"],
  ["web site", "webpage"],
  ["webpage", "webpage"],
  ["dataset", "dataset"],
  ["patent", "patent"],
]);

/** `genre` values a host's that mark its parts as journal articles. */
const SERIAL_GENRES = ["periodical", "journal", "academic journal", "newspaper", "magazine"];

/** The `<relatedItem type="host">` a part was published in. */
const hostOf = (mods: Xml.Element): Option.Option<Xml.Element> =>
  Array.findFirst(kids(mods, "relatedItem"), (item) =>
    Option.contains(attribute(item, "type"), "host"),
  );

/** Lower-cased `genre` terms of `element`. */
const genres = (element: Xml.Element): ReadonlyArray<string> =>
  Array.map(texts(element, ["genre"]), String.toLowerCase);

/** Whether `element` is a serial: a serial genre, or `continuing` issuance. */
const isSerial = (element: Xml.Element): boolean =>
  Array.some(genres(element), (genre) => Array.contains(SERIAL_GENRES, genre)) ||
  Array.contains(
    Array.map(texts(element, ["originInfo", "issuance"]), String.toLowerCase),
    "continuing",
  );

/**
 * A record's CSL type: its own known `genre`; else, for a part of a host, a
 * journal article in a serial and a chapter otherwise; else a book for
 * `monographic` issuance; else from its identifier.
 */
function modsType(mods: Xml.Element, host: Option.Option<Xml.Element>): Option.Option<CslItemType> {
  return Option.firstSomeOf([
    Array.findFirst(genres(mods), (genre) => HashMap.get(MODS_GENRES, genre)),
    Option.map(host, (item): CslItemType => (isSerial(item) ? "article-journal" : "chapter")),
    Option.as(
      Array.findFirst(
        texts(mods, ["originInfo", "issuance"]),
        (issuance) => String.toLowerCase(issuance) === "monographic",
      ),
      "book" as const,
    ),
  ]);
}

/** A record's main title: the `titleInfo` without a `type`, else the first, with its `nonSort` prefix. */
function modsTitle(mods: Xml.Element): readonly [Option.Option<string>, Option.Option<string>] {
  const infos = kids(mods, "titleInfo");
  const main = Option.orElse(
    Array.findFirst(infos, (info) => Option.isNone(attribute(info, "type"))),
    () => Array.head(infos),
  );
  const title = Option.flatMap(main, (info) =>
    Option.map(text(info, ["title"]), (value) =>
      Option.match(text(info, ["nonSort"]), {
        onNone: () => value,
        onSome: (article) => `${article} ${value}`,
      }),
    ),
  );
  return [title, Option.flatMap(main, (info) => text(info, ["subTitle"]))];
}

/** The role a MODS `<name>` plays: `author` (also with no role), `editor`, or another. */
const roleOf = (name: Xml.Element): "author" | "editor" | "other" => {
  const roles = Array.map(texts(name, ["role", "roleTerm"]), String.toLowerCase);
  return Match.value(roles).pipe(
    Match.when(Array.isReadonlyArrayEmpty, () => "author" as const),
    Match.when(
      (terms) =>
        Array.some(
          terms,
          (term) => term === "author" || term === "aut" || term === "creator" || term === "cre",
        ),
      () => "author" as const,
    ),
    Match.when(
      (terms) => Array.some(terms, (term) => term === "editor" || term === "edt"),
      () => "editor" as const,
    ),
    Match.orElse(() => "other" as const),
  );
};

/** A MODS `<name>` as a CSL name: typed `family` / `given` parts, else the whole name. */
function modsName(name: Xml.Element): Option.Option<CslName> {
  const parts = kids(name, "namePart");
  const typed = (type: string): ReadonlyArray<string> =>
    Array.getSomes(
      Array.map(
        Array.filter(parts, (part) => Option.contains(attribute(part, "type"), type)),
        textOf,
      ),
    );
  const family = typed("family");
  const given = typed("given");
  const whole = Array.getSomes(
    Array.map(
      Array.filter(parts, (part) => Option.isNone(attribute(part, "type"))),
      textOf,
    ),
  ).join(" ");
  if (Array.isReadonlyArrayNonEmpty(family)) {
    return readCslName({ family: family.join(" "), given: given.join(" ") });
  }
  return Option.contains(attribute(name, "type"), "corporate")
    ? readCslName({ literal: whole })
    : parsePersonName([whole, ...given].join(" "));
}

/** The CSL names of a record's `<name>`s in `role`, bounded. */
const modsNames = (mods: Xml.Element, role: "author" | "editor", maxAuthors: number): CslName[] =>
  Array.getSomes(
    Array.map(
      Array.filter(kids(mods, "name"), (name) => roleOf(name) === role),
      modsName,
    ),
  ).slice(0, maxAuthors);

/** The values of a record's `<identifier>`s of a type (case-insensitive). */
const identifiers = (scopes: ReadonlyArray<Xml.Element>, type: string): ReadonlyArray<string> =>
  Array.getSomes(
    Array.map(
      Array.filter(
        Array.flatMap(scopes, (scope) => kids(scope, "identifier")),
        (identifier) => Option.contains(attribute(identifier, "type"), type),
      ),
      textOf,
    ),
  );

/** The first text down `path` in any of `scopes`, in order. */
const firstIn = (
  scopes: ReadonlyArray<Xml.Element>,
  path: ReadonlyArray<string>,
): Option.Option<string> => Array.head(Array.flatMap(scopes, (scope) => texts(scope, path)));

/** A `<part>`'s `<detail>` number of one of `types`. */
const detail = (
  parts: ReadonlyArray<Xml.Element>,
  types: ReadonlyArray<string>,
): Option.Option<string> =>
  Array.head(
    Array.flatMap(
      Array.filter(
        Array.flatMap(parts, (part) => kids(part, "detail")),
        (element: Xml.Element) =>
          Array.some(types, (type) => Option.contains(attribute(element, "type"), type)),
      ),
      (element: Xml.Element) => texts(element, ["number"]),
    ),
  );

/** A `<part>`'s page range: an `<extent>`'s `start`–`end`, or its `list`. */
const pages = (parts: ReadonlyArray<Xml.Element>): Option.Option<string> =>
  Array.head(
    Array.getSomes(
      Array.map(
        Array.flatMap(parts, (part) => kids(part, "extent")),
        (extent) =>
          Option.firstSomeOf([
            Option.map(text(extent, ["start"]), (start) =>
              Option.match(text(extent, ["end"]), {
                onNone: () => start,
                onSome: (end) => `${start}-${end}`,
              }),
            ),
            text(extent, ["list"]),
          ]),
      ),
    ),
  );

/** Maps one `<mods>` record to a {@link ParseOutcome}. */
function modsOutcome(mods: Xml.Element, config: Settings): ParseOutcome {
  const host = hostOf(mods);
  const scopes = [mods, ...Option.toArray(host)];
  const parts = Array.flatMap(scopes, (scope) => kids(scope, "part"));
  const [title, subtitle] = modsTitle(mods);
  const key = Option.firstSomeOf([
    Option.flatMap(Record.get(mods.attributes, "ID"), (id) =>
      Option.liftPredicate(id.trim(), String.isNonEmpty),
    ),
    text(mods, ["recordInfo", "recordIdentifier"]),
  ]);
  return toOutcome(
    {
      type: modsType(mods, host),
      title,
      subtitle,
      year: Option.flatMap(
        Option.firstSomeOf([
          firstIn(scopes, ["originInfo", "dateIssued"]),
          firstIn(parts, ["date"]),
          firstIn(scopes, ["originInfo", "copyrightDate"]),
        ]),
        yearOf,
      ),
      publisher: firstIn(scopes, ["originInfo", "publisher"]),
      containerTitle: Option.flatMap(host, (item) => text(item, ["titleInfo", "title"])),
      volume: detail(parts, ["volume"]),
      issue: detail(parts, ["issue", "number"]),
      page: pages(parts),
      isbn: firstDecoded(serialsOf(identifiers(scopes, "isbn")), decodeIsbn),
      issn: firstDecoded(serialsOf(identifiers(scopes, "issn")), decodeIssn),
      doi: Array.head(identifiers([mods], "doi")),
      pmid: firstDecoded(identifiers([mods], "pmid"), decodePmid),
      pmcid: firstDecoded(
        [...identifiers([mods], "pmcid"), ...identifiers([mods], "pmc")],
        decodePmcid,
      ),
      arxiv: firstDecoded(identifiers([mods], "arxiv"), decodeArxiv),
      id: key,
      citationKey: key,
      names: modsNames(mods, "author", config.maxAuthors),
      editors: modsNames(mods, "editor", config.maxAuthors),
    },
    "mods",
    config,
  );
}

/**
 * Parses a MODS document (a `<modsCollection>` of `<mods>` records, or one
 * `<mods>`, in the MODS namespace under any prefix or none) into per-record
 * {@link ParseOutcome}s. It maps the main `titleInfo` (`nonSort`, `title`,
 * `subTitle`) to the title; `name`s with no role or an author role to the
 * authors and with an editor role to the editors (typed `namePart`s, else the
 * whole name; a `corporate` name as a literal); a known `genre` to the CSL
 * type, else a part of a serial host to a journal article and of another
 * host to a chapter; the `relatedItem type="host"` title to the container;
 * `originInfo` `dateIssued` and `publisher`; `part` `detail`s (`volume`,
 * `issue`) and `extent` pages; the `identifier`s `isbn`, `issn`, `doi`,
 * `pmid`, `pmcid` and `arxiv`; and the record's `ID` (or its
 * `recordInfo/recordIdentifier`) to its `id` and `citation-key`. Records are
 * stamped `provenance.source: "mods"` and carry no position.
 *
 * Never fails, like {@link parseEndnoteXml}: a document that is not
 * namespace-well-formed keeps the records before the fault and ends with one
 * `malformed` outcome.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import * as Effect from "effect/Effect"
 * import { parseMods } from "@thomasfosterau/effect-bib/Xml"
 *
 * const mods = `<modsCollection xmlns="http://www.loc.gov/mods/v3"><mods>
 *   <titleInfo><title>Sapiens</title></titleInfo>
 *   <name type="personal"><namePart type="family">Harari</namePart><namePart type="given">Yuval Noah</namePart></name>
 *   <originInfo><dateIssued>2015</dateIssued></originInfo>
 *   <identifier type="isbn">9780062316097</identifier>
 * </mods></modsCollection>`
 *
 * const [outcome] = Effect.runSync(parseMods(mods))
 * assert.strictEqual(outcome.outcome === "parsed" ? outcome.record.author?.[0]?.family : undefined, "Harari")
 * ```
 *
 * @since 0.3.0
 */
export function parseMods(
  content: string,
  options: ParseOptions = {},
): Effect.Effect<ParseOutcome[]> {
  return parseXml(
    content,
    options,
    (input, limit) =>
      Effect.filterOrElse(
        readElements(input, ["*", "{*}mods"], limit),
        // A collection, or a document that broke off; else the root may be one `<mods>`.
        (inCollection) =>
          Array.isReadonlyArrayNonEmpty(inCollection.elements) || inCollection.broken,
        () => readElements(input, ["{*}mods"], limit),
      ),
    modsOutcome,
  );
}

// ── Front door ────────────────────────────────────────────────────────

/**
 * Parses `content` of an {@link XmlImportFormat} into per-record
 * {@link ParseOutcome}s, with the format's own parser
 * ({@link parseEndnoteXml}, {@link parseMods}).
 *
 * @since 0.3.0
 */
export function parseBibliographicXml(
  content: string,
  format: XmlImportFormat,
  options: ParseOptions = {},
): Effect.Effect<ParseOutcome[]> {
  return format === "mods" ? parseMods(content, options) : parseEndnoteXml(content, options);
}

/**
 * Guesses the {@link XmlImportFormat} of `content` from its root element:
 * `<xml>` holding `<records>` is EndNote XML, `<mods>` or `<modsCollection>`
 * (under any prefix) is MODS. Looks at the first 4 KB only.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import * as Option from "effect/Option"
 * import { detectXmlFormat } from "@thomasfosterau/effect-bib/Xml"
 *
 * assert.deepStrictEqual(detectXmlFormat("<xml><records><record/></records></xml>"), Option.some("endnote-xml"))
 * assert.deepStrictEqual(detectXmlFormat('<mods:mods xmlns:mods="http://www.loc.gov/mods/v3"/>'), Option.some("mods"))
 * assert.deepStrictEqual(detectXmlFormat("<rss/>"), Option.none())
 * ```
 *
 * @since 0.3.0
 */
export function detectXmlFormat(content: string): Option.Option<XmlImportFormat> {
  const head = content.slice(0, 4096);
  // The root's start tag: the first tag that is not a declaration, comment or DOCTYPE.
  const root = /<([A-Za-z_][\w.-]*:)?([A-Za-z_][\w.-]*)[\s/>]/.exec(
    head.replace(/<[?!][^>]*>/g, ""),
  );
  return Option.flatMap(Option.fromNullishOr(root?.[2]), (name): Option.Option<XmlImportFormat> =>
    name === "xml" && /<records[\s>]/.test(head)
      ? Option.some("endnote-xml")
      : name === "mods" || name === "modsCollection"
        ? Option.some("mods")
        : Option.none(),
  );
}
