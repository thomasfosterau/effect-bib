/**
 * The {@link Biblio.BiblioRecord} ↔ RDF `Dataset` mapping over the BIBO, FaBiO,
 * Dublin Core terms, PRISM and schema.org vocabularies, so a record can be
 * published as JSON-LD or Turtle and read back from any linked-data source.
 * Every record is described as a `schema:Dataset` node (plus the class its
 * CSL item type maps to); identifiers prefer `https://doi.org/<doi>` as the
 * subject IRI. Reading is total and lenient, in the same discipline as
 * {@link fromCslJson}: text is sanitised, identifiers pass their checksum
 * decoders, and a dataset with no record-like subject yields no record.
 *
 * @copyright Thomas Foster
 * @module effect-bib/rdf/dataset
 * @since 0.8.0
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as String from "effect/String";
import type * as Types from "effect/Types";
import { Dataset, PrefixMap, Serialization, Term, Vocab } from "@thomasfosterau/effect-rdf";
import { JsonLd } from "@thomasfosterau/effect-rdf/jsonld";
import { Turtle } from "@thomasfosterau/effect-rdf/turtle";
import {
  type Arxiv,
  decodeArxiv,
  decodeDoi,
  decodeIsbn,
  decodeIssn,
  decodeOrcid,
  decodePmcid,
  decodePmid,
  type Doi,
  type Isbn,
  type Issn,
  type Pmcid,
  type Pmid,
} from "../Identifiers.ts";
import * as Biblio from "../Record.ts";
import {
  capped,
  endOutcomes,
  type ParseOptions,
  type ParseOutcome,
  parsed,
  type Settings,
  settings,
  skipped,
} from "../read/shared.ts";
import { bibo, bib, dc, dcterms, fabio, foaf, prism, schema, z } from "./vocab.ts";

/**
 * Options for writing a record as RDF: the {@link Biblio.RecordLimits} plus the
 * base IRI relative subject IRIs resolve against.
 *
 * @since 0.8.0
 */
export interface RdfWriteOptions extends Biblio.RecordLimits {
  readonly baseIri?: string;
}

/**
 * Options for reading records from a dataset: which {@link Biblio.ProvenanceSource}
 * to stamp, the parse mode and bounds, plus the base IRI relative IRIs in
 * the document resolved against.
 *
 * @since 0.8.0
 */
export interface RdfReadOptions extends ParseOptions {
  readonly source: Biblio.ProvenanceSource;
  readonly baseIri?: string;
}

/** The prefixes every serialisation of this entry declares. */
const PREFIXES = {
  rdf: Vocab.rdf.base,
  xsd: Vocab.xsd.base,
  dc: dc.base,
  dcterms: dcterms.base,
  foaf: foaf.base,
  prism: prism.base,
  bib: bib.base,
  z: z.base,
  bibo: bibo.base,
  fabio: fabio.base,
  schema: schema.base,
} as const;

/** The `@context` every JSON-LD serialisation of this entry declares. */
const JSONLD_CONTEXT = PREFIXES;

/** The CSL item types each RDF class reads back as, most specific first. */
const CLASS_TO_TYPE: ReadonlyArray<readonly [Term.NamedNode, Biblio.CslItemType]> = [
  [schema.ScholarlyArticle, "article-journal"],
  [bibo.AcademicArticle, "article-journal"],
  [bibo.Article, "article-journal"],
  [fabio.JournalArticle, "article-journal"],
  [bib.Article, "article-journal"],
  [schema.Book, "book"],
  [bibo.Book, "book"],
  [fabio.Book, "book"],
  [bib.Book, "book"],
  [schema.Chapter, "chapter"],
  [bibo.BookSection, "chapter"],
  [fabio.BookChapter, "chapter"],
  [bib.BookSection, "chapter"],
  [fabio.ConferencePaper, "paper-conference"],
  [bib.ConferencePaper, "paper-conference"],
  [schema.Thesis, "thesis"],
  [bibo.Thesis, "thesis"],
  [fabio.Thesis, "thesis"],
  [bib.Thesis, "thesis"],
  [bibo.Report, "report"],
  [fabio.Report, "report"],
  [bib.Report, "report"],
  [schema.WebPage, "webpage"],
  [bib.WebPage, "webpage"],
];

/** The classes a CSL item type writes, beside the `schema:Dataset` wrapper. */
const TYPE_TO_CLASSES: Readonly<
  Partial<Record<Biblio.CslItemType, ReadonlyArray<Term.NamedNode>>>
> = {
  "article-journal": [schema.ScholarlyArticle, bibo.AcademicArticle, fabio.JournalArticle],
  article: [schema.ScholarlyArticle, bibo.Article, fabio.Expression],
  book: [schema.Book, bibo.Book, fabio.Book],
  chapter: [schema.Chapter, bibo.BookSection, fabio.BookChapter],
  "paper-conference": [schema.CreativeWork, fabio.ConferencePaper, bib.ConferencePaper],
  thesis: [schema.Thesis, bibo.Thesis, fabio.Thesis],
  report: [schema.CreativeWork, bibo.Report, fabio.Report],
  webpage: [schema.WebPage, bib.WebPage],
};

/** The generic classes written for the CSL types without a specific mapping. */
const GENERIC_CLASSES: ReadonlyArray<Term.NamedNode> = [
  schema.CreativeWork,
  bibo.Document,
  fabio.Expression,
];

/** Zotero `z:itemType` literals to CSL item types. */
const ZOTERO_TYPE_ENTRIES: ReadonlyArray<readonly [string, Biblio.CslItemType]> = [
  ["journalArticle", "article-journal"],
  ["book", "book"],
  ["bookSection", "chapter"],
  ["conferencePaper", "paper-conference"],
  ["thesis", "thesis"],
  ["report", "report"],
  ["webpage", "webpage"],
  ["document", "document"],
];
const ZOTERO_TYPE = HashMap.fromIterable(ZOTERO_TYPE_ENTRIES);

/**
 * The subject IRI a record is described at: its DOI's, its URL's, else a
 * blank node.
 *
 * @since 0.8.0
 */
export const recordSubject = (record: Biblio.BiblioRecord): Term.Subject => {
  const doi = record.identifiers.doi;
  if (doi !== undefined) return Term.namedNode(`https://doi.org/${doi}`);
  const url = record.URL;
  if (url !== undefined && /^https?:\/\//i.test(url)) return Term.namedNode(url);
  return Term.blankNode();
};

/** Adds `baseIri` to an options object when one is given. */
const withBaseIri = <O extends object>(
  options: O,
  baseIri: Option.Option<string>,
): O & { baseIri?: string } =>
  Option.isNone(baseIri) ? options : { ...options, baseIri: baseIri.value };

/** Pads a date part to two digits. */
const twoDigits = (part: number): string => String.padStart(2, "0")(globalThis.String(part));

/** Formats a CSL date as an `xsd:date` lexical form (`YYYY`, `YYYY-MM`, `YYYY-MM-DD`). */
const dateLexical = (date: Biblio.CslDate): Option.Option<string> => {
  const parts = Option.flatMap(Option.fromUndefinedOr(date["date-parts"]), (dp) =>
    Array.get(dp, 0),
  );
  if (Option.isSome(parts)) {
    const year = Option.flatMap(Array.get(parts.value, 0), (count) => Biblio.sanitiseYear(count));
    if (Option.isNone(year)) return Option.none();
    const month = Array.get(parts.value, 1);
    const day = Array.get(parts.value, 2);
    if (Option.isNone(month)) return Option.some(`${year.value}`);
    if (Option.isNone(day)) return Option.some(`${year.value}-${twoDigits(month.value)}`);
    return Option.some(`${year.value}-${twoDigits(month.value)}-${twoDigits(day.value)}`);
  }
  return Option.flatMap(Option.fromUndefinedOr(date.raw), (raw) => {
    const match = /(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?/.exec(raw);
    if (match === null) return Option.none();
    const year = Option.flatMap(Array.get(match, 1), (value) =>
      Option.flatMap(Option.fromNullishOr(value), Biblio.sanitiseYear),
    );
    if (Option.isNone(year)) return Option.none();
    const month = Option.flatMap(Array.get(match, 2), Option.fromNullishOr);
    const day = Option.flatMap(Array.get(match, 3), Option.fromNullishOr);
    if (Option.isNone(month)) return Option.some(`${year.value}`);
    if (Option.isNone(day)) return Option.some(`${year.value}-${month.value.padStart(2, "0")}`);
    return Option.some(
      `${year.value}-${month.value.padStart(2, "0")}-${day.value.padStart(2, "0")}`,
    );
  });
};

/** The page range as `[first, last]` when it splits on a dash. */
const pageRange = (page: string): Option.Option<readonly [string, string]> => {
  const match = /^(\S+)[–-](\S+)$/.exec(page.trim());
  if (match === null) return Option.none();
  return Option.map(
    Option.all([Array.get(match, 1), Array.get(match, 2)]),
    ([first, last]) => [first, last] as const,
  );
};

/** Builds the `schema:Person` node quads for one CSL name, linked from `subject` by `predicate`. */
const personQuads = (
  subject: Term.Subject,
  predicate: Term.Predicate,
  name: Biblio.CslName,
  maxFieldLength: number,
): ReadonlyArray<Term.Quad> => {
  const node: Term.Subject =
    name.orcid !== undefined ? Term.namedNode(`https://orcid.org/${name.orcid}`) : Term.blankNode();
  const quads: Array<Term.Quad> = [Term.quad(subject, predicate, node)];
  quads.push(Term.quad(node, Vocab.rdf.type, schema.Person));
  const display = Option.flatMap(Biblio.cslNameDisplay(name), (value) =>
    Biblio.sanitiseText(value, maxFieldLength),
  );
  if (Option.isSome(display)) quads.push(Term.quad(node, schema.name, Term.literal(display.value)));
  const family = Option.flatMap(Option.fromUndefinedOr(name.family), (value) =>
    Biblio.sanitiseText(value, maxFieldLength),
  );
  if (Option.isSome(family))
    quads.push(Term.quad(node, foaf.familyName, Term.literal(family.value)));
  const given = Option.flatMap(Option.fromUndefinedOr(name.given), (value) =>
    Biblio.sanitiseText(value, maxFieldLength),
  );
  if (Option.isSome(given)) quads.push(Term.quad(node, foaf.givenName, Term.literal(given.value)));
  return quads;
};

/** The name-variable writers: CSL variable → the RDF predicates it writes. */
const NAME_VARS: ReadonlyArray<
  readonly [
    keyof Pick<Biblio.BiblioRecord, "author" | "editor" | "translator" | "contributor">,
    Term.Predicate,
    Option.Option<Term.Predicate>,
  ]
> = [
  ["author", schema.author, Option.some(dcterms.creator)],
  ["editor", schema.editor, Option.none()],
  ["translator", schema.translator, Option.none()],
  ["contributor", schema.contributor, Option.some(dcterms.contributor)],
];

/** Writes the type quads: the `schema:Dataset` wrapper plus the item type's classes. */
const typeQuads = (
  subject: Term.Subject,
  record: Biblio.BiblioRecord,
): ReadonlyArray<Term.Quad> => [
  Term.quad(subject, Vocab.rdf.type, schema.Dataset),
  ...Array.map(TYPE_TO_CLASSES[record.type] ?? GENERIC_CLASSES, (cls) =>
    Term.quad(subject, Vocab.rdf.type, cls),
  ),
];

/** Writes one sanitised text value under each of `predicates`. */
const textQuads = (
  subject: Term.Subject,
  value: Option.Option<string>,
  maxFieldLength: number,
  predicates: readonly Term.Predicate[],
): ReadonlyArray<Term.Quad> => {
  const clean = Option.flatMap(value, (text) => Biblio.sanitiseText(text, maxFieldLength));
  return Option.isSome(clean)
    ? Array.map(predicates, (predicate) => Term.quad(subject, predicate, Term.literal(clean.value)))
    : [];
};

/** Writes the scalar CSL text variables the mapping covers. */
const textFieldQuads = (
  subject: Term.Subject,
  record: Biblio.BiblioRecord,
  maxFieldLength: number,
): ReadonlyArray<Term.Quad> => [
  ...textQuads(subject, Option.fromUndefinedOr(record.title), maxFieldLength, [
    dcterms.title,
    schema.name,
  ]),
  ...textQuads(subject, Option.fromUndefinedOr(record["title-short"]), maxFieldLength, [
    schema.alternateName,
  ]),
  ...textQuads(subject, Option.fromUndefinedOr(record.abstract), maxFieldLength, [
    dcterms.abstract,
    schema.description,
    dc.description,
  ]),
  ...textQuads(subject, Option.fromUndefinedOr(record.language), maxFieldLength, [
    dcterms.language,
    schema.inLanguage,
  ]),
  ...textQuads(subject, Option.fromUndefinedOr(record.keyword), maxFieldLength, [
    schema.keywords,
    dc.subject,
  ]),
  ...textQuads(subject, Option.fromUndefinedOr(record.URL), maxFieldLength, [schema.url]),
  ...textQuads(subject, Option.fromUndefinedOr(record.genre), maxFieldLength, [schema.genre]),
  ...textQuads(subject, Option.fromUndefinedOr(record.edition), maxFieldLength, [
    bibo.edition,
    schema.bookEdition,
  ]),
  ...textQuads(subject, Option.fromUndefinedOr(record["number-of-pages"]), maxFieldLength, [
    bibo.numPages,
  ]),
  ...textQuads(subject, Option.fromUndefinedOr(record.volume), maxFieldLength, [
    bibo.volume,
    prism.volume,
  ]),
  ...textQuads(subject, Option.fromUndefinedOr(record.issue), maxFieldLength, [
    bibo.issue,
    prism.number,
  ]),
  ...textQuads(subject, Option.fromUndefinedOr(record.page), maxFieldLength, [bibo.pages]),
  ...pageQuads(subject, Option.fromUndefinedOr(record.page)),
];

/** Writes a page range's start / end under schema.org and PRISM. */
const pageQuads = (
  subject: Term.Subject,
  page: Option.Option<string>,
): ReadonlyArray<Term.Quad> => {
  const range = Option.flatMap(page, pageRange);
  return Option.isSome(range)
    ? [
        Term.quad(subject, schema.pageStart, Term.literal(range.value[0])),
        Term.quad(subject, schema.pageEnd, Term.literal(range.value[1])),
        Term.quad(subject, prism.startingPage, Term.literal(range.value[0])),
        Term.quad(subject, prism.endingPage, Term.literal(range.value[1])),
      ]
    : [];
};

/** Writes the identifier quads: BIBO / PRISM / schema.org forms plus prefixed DC identifiers. */
const identifierQuads = (
  subject: Term.Subject,
  identifiers: Biblio.RecordIdentifiers,
  maxFieldLength: number,
): ReadonlyArray<Term.Quad> => {
  const { doi, isbn, issn, pmid, pmcid, arxiv } = identifiers;
  return [
    ...textQuads(subject, Option.fromUndefinedOr(doi), maxFieldLength, [
      bibo.doi,
      prism.doi,
      schema.identifier,
    ]),
    ...textQuads(subject, Option.fromUndefinedOr(isbn), maxFieldLength, [
      bibo.isbn,
      schema.identifier,
    ]),
    ...textQuads(subject, Option.fromUndefinedOr(issn), maxFieldLength, [bibo.issn, prism.issn]),
    ...prefixedQuads(subject, Option.fromUndefinedOr(pmid), "PMID: "),
    ...prefixedQuads(subject, Option.fromUndefinedOr(pmcid), "PMCID: "),
    ...prefixedQuads(subject, Option.fromUndefinedOr(arxiv), "arXiv: "),
  ];
};

/** Writes a branded identifier as a `dcterms:identifier` literal with its prefix. */
const prefixedQuads = (
  subject: Term.Subject,
  value: Option.Option<string>,
  prefix: string,
): ReadonlyArray<Term.Quad> =>
  Option.isNone(value)
    ? []
    : [Term.quad(subject, dcterms.identifier, Term.literal(`${prefix}${value.value}`))];

/** Writes the issue date as typed `dcterms:issued` / `schema:datePublished` literals. */
const dateQuads = (
  subject: Term.Subject,
  issued: Option.Option<Biblio.CslDate>,
): ReadonlyArray<Term.Quad> => {
  const lexical = Option.flatMap(issued, dateLexical);
  return Option.isSome(lexical)
    ? [
        Term.quad(subject, dcterms.issued, Term.literal(lexical.value, Vocab.xsd.date)),
        Term.quad(subject, schema.datePublished, Term.literal(lexical.value, Vocab.xsd.date)),
      ]
    : [];
};

/** Writes the publisher as DC literals and a `schema:Organization` node. */
const publisherQuads = (
  subject: Term.Subject,
  publisher: Option.Option<string>,
  maxFieldLength: number,
): ReadonlyArray<Term.Quad> => {
  const clean = Option.flatMap(publisher, (value) => Biblio.sanitiseText(value, maxFieldLength));
  return [
    ...textQuads(subject, publisher, maxFieldLength, [dcterms.publisher, dc.publisher]),
    ...(Option.isSome(clean)
      ? (() => {
          const node = Term.blankNode();
          return [
            Term.quad(subject, schema.publisher, node),
            Term.quad(node, Vocab.rdf.type, schema.Organization),
            Term.quad(node, schema.name, Term.literal(clean.value)),
          ];
        })()
      : []),
  ];
};

/** Writes the container as a `schema:Periodical` node plus a PRISM publication name. */
const containerQuads = (
  subject: Term.Subject,
  record: Biblio.BiblioRecord,
  issn: Option.Option<string>,
  maxFieldLength: number,
): ReadonlyArray<Term.Quad> => {
  const clean = Option.flatMap(Option.fromUndefinedOr(record["container-title"]), (value) =>
    Biblio.sanitiseText(value, maxFieldLength),
  );
  if (Option.isNone(clean)) return [];
  const container = Term.blankNode();
  const short = Option.flatMap(Option.fromUndefinedOr(record["container-title-short"]), (value) =>
    Biblio.sanitiseText(value, maxFieldLength),
  );
  return [
    Term.quad(subject, schema.isPartOf, container),
    Term.quad(subject, dcterms.isPartOf, container),
    Term.quad(subject, prism.publicationName, Term.literal(clean.value)),
    Term.quad(container, Vocab.rdf.type, schema.Periodical),
    Term.quad(container, schema.name, Term.literal(clean.value)),
    ...(Option.isSome(short)
      ? [Term.quad(container, schema.alternateName, Term.literal(short.value))]
      : []),
    ...(Option.isNone(issn) ? [] : [Term.quad(container, schema.issn, Term.literal(issn.value))]),
  ];
};

/** Writes the name variables as `schema:Person` nodes under their schema.org / DC predicates. */
const nameQuads = (
  subject: Term.Subject,
  record: Biblio.BiblioRecord,
  maxFieldLength: number,
  maxAuthors: number,
): ReadonlyArray<Term.Quad> =>
  Array.flatMap(NAME_VARS, ([variable, predicate, alternate]) => {
    const names = record[variable];
    if (names === undefined) return [];
    return Array.flatMap(names.slice(0, maxAuthors), (name) => [
      ...personQuads(subject, predicate, name, maxFieldLength),
      ...Array.flatMap(Option.toArray(alternate), (part) =>
        personQuads(subject, part, name, maxFieldLength),
      ),
    ]);
  });

/**
 * Maps one {@link Biblio.BiblioRecord} to its RDF quads: a `schema:Dataset` node
 * (typed with the classes its CSL item type maps to) carrying Dublin Core
 * terms, PRISM, BIBO, FaBiO and schema.org properties. The subject is the
 * record's DOI IRI or URL when it has one, else a blank node.
 *
 * @since 0.8.0
 */
export const recordToQuads = (
  record: Biblio.BiblioRecord,
  options: RdfWriteOptions = {},
): ReadonlyArray<Term.Quad> => {
  const maxFieldLength = options.maxFieldLength ?? 2000;
  const maxAuthors = options.maxAuthors ?? 100;
  const subject = recordSubject(record);
  return [
    ...typeQuads(subject, record),
    ...textFieldQuads(subject, record, maxFieldLength),
    ...identifierQuads(subject, record.identifiers, maxFieldLength),
    ...dateQuads(subject, Option.fromUndefinedOr(record.issued)),
    ...publisherQuads(subject, Option.fromUndefinedOr(record.publisher), maxFieldLength),
    ...containerQuads(
      subject,
      record,
      Option.fromUndefinedOr(record.identifiers.issn),
      maxFieldLength,
    ),
    ...nameQuads(subject, record, maxFieldLength, maxAuthors),
  ];
};

/**
 * Maps one {@link Biblio.BiblioRecord} to an RDF {@link Dataset.Dataset}.
 *
 * @since 0.8.0
 */
export const recordToDataset = (
  record: Biblio.BiblioRecord,
  options: RdfWriteOptions = {},
): Dataset.Dataset => Dataset.fromIterable(recordToQuads(record, options));

/**
 * Maps records to one RDF {@link Dataset.Dataset}, one described node each.
 *
 * @since 0.8.0
 */
export const recordsToDataset = (
  records: Iterable<Biblio.BiblioRecord>,
  options: RdfWriteOptions = {},
): Dataset.Dataset =>
  Dataset.fromIterable(
    Array.flatMap(Array.fromIterable(records), (record) => recordToQuads(record, options)),
  );

// ── Reading ────────────────────────────────────────────────────────────

/** The first literal object of `subject`/`predicate` whose value passes `keep`. */
const firstLiteral = (
  dataset: Dataset.Dataset,
  subject: Term.Subject,
  predicates: readonly Term.Predicate[],
  keep: (value: string) => boolean = () => true,
): Option.Option<string> =>
  Option.map(
    Array.findFirst(
      Array.flatMap(predicates, (predicate) => Dataset.objectsOf(dataset, subject, predicate)),
      (object): object is Term.Literal => Term.isLiteral(object) && keep(object.value),
    ),
    (literal) => literal.value,
  );

/** The first sanitised text of `subject`/`predicates`. */
const textOf = (
  dataset: Dataset.Dataset,
  subject: Term.Subject,
  predicates: readonly Term.Predicate[],
  maxFieldLength: number,
): Option.Option<string> =>
  Option.flatMap(firstLiteral(dataset, subject, predicates), (value) =>
    Biblio.sanitiseText(value, maxFieldLength),
  );

/** The name of a node object (a container / publisher): a literal, or the node's name. */
const nodeName = (
  dataset: Dataset.Dataset,
  node: Term.Object,
  maxFieldLength: number,
): Option.Option<string> => {
  if (Term.isLiteral(node)) return Biblio.sanitiseText(node.value, maxFieldLength);
  return textOf(dataset, node, [schema.name, dcterms.title, dc.title, foaf.name], maxFieldLength);
};

/** The name of the first of `objects` that has one. */
const firstNodeName = (
  dataset: Dataset.Dataset,
  objects: readonly Term.Object[],
  maxFieldLength: number,
): Option.Option<string> =>
  Option.flatMap(
    Array.findFirst(objects, (object1) =>
      Option.isSome(nodeName(dataset, object1, maxFieldLength)),
    ),
    (object1) => nodeName(dataset, object1, maxFieldLength),
  );

/** Reads one author-like node as a {@link Biblio.CslName}. */
const personFromNode = (
  dataset: Dataset.Dataset,
  node: Term.Object,
): Option.Option<Biblio.CslName> => {
  if (Term.isLiteral(node)) return Biblio.parsePersonName(node.value);
  if (!Term.isResource(node)) return Option.none();
  const name = firstLiteral(dataset, node, [schema.name, foaf.name]);
  const given = firstLiteral(dataset, node, [foaf.givenName, foaf.firstName]);
  const family = firstLiteral(dataset, node, [foaf.familyName, foaf.lastName, foaf.surname]);
  const orcid =
    Term.isNamedNode(node) && node.value.startsWith("https://orcid.org/")
      ? decodeOrcid(node.value.slice("https://orcid.org/".length))
      : Option.flatMap(firstLiteral(dataset, node, [schema.identifier]), decodeOrcid);
  const withOrcid = (value: Biblio.CslName): Biblio.CslName =>
    Option.isSome(orcid) ? { ...value, orcid: orcid.value } : value;
  if (Option.isSome(given) || Option.isSome(family)) {
    return Option.map(
      Biblio.makeCslName({
        given: Option.getOrUndefined(given),
        family: Option.getOrUndefined(family),
      }),
      withOrcid,
    );
  }
  // A name-only node: "Family, Given" parses structurally, anything else stays literal.
  return Option.map(
    Option.flatMap(name, (text) =>
      text.includes(",") ? Biblio.parsePersonName(text) : Biblio.makeCslName({ literal: text }),
    ),
    withOrcid,
  );
};

/** The names one predicate links from `subject`, capped. */
const namesAt = (
  dataset: Dataset.Dataset,
  subject: Term.Subject,
  predicate: Term.Predicate,
  config: Settings,
): ReadonlyArray<Biblio.CslName> =>
  Array.filterMap(
    Dataset.objectsOf(dataset, subject, predicate),
    (object): Result.Result<Biblio.CslName, void> => {
      const name = personFromNode(dataset, object);
      return Option.isSome(name) ? Result.succeed(name.value) : Result.failVoid;
    },
  ).slice(0, config.maxAuthors);

/** Reads a name list from the first of `predicates` that yields any names. */
const namesOf = (
  dataset: Dataset.Dataset,
  subject: Term.Subject,
  predicates: readonly Term.Predicate[],
  config: Settings,
): Option.Option<ReadonlyArray<Biblio.CslName>> => {
  const nonEmpty = Array.findFirst(predicates, (predicate) =>
    Array.isReadonlyArrayNonEmpty(namesAt(dataset, subject, predicate, config)),
  );
  return Option.map(nonEmpty, (predicate) => namesAt(dataset, subject, predicate, config));
};

/** Whether the subject carries one of the known record classes. */
const hasRecordClass = (dataset: Dataset.Dataset, subject: Term.Subject): boolean =>
  Dataset.count(dataset, { subject, predicate: Vocab.rdf.type, object: schema.Dataset }) > 0 ||
  Array.some(
    CLASS_TO_TYPE,
    ([cls]) => Dataset.count(dataset, { subject, predicate: Vocab.rdf.type, object: cls }) > 0,
  );

/** The classes of the helper nodes a record links to, never record subjects themselves. */
const HELPER_CLASSES: ReadonlyArray<Term.NamedNode> = [
  schema.Person,
  schema.Organization,
  schema.Periodical,
  foaf.Person,
];

/** Whether a subject is a helper node (a person, organization or periodical). */
const hasHelperClass = (dataset: Dataset.Dataset, subject: Term.Subject): boolean =>
  Array.some(
    HELPER_CLASSES,
    (cls) => Dataset.count(dataset, { subject, predicate: Vocab.rdf.type, object: cls }) > 0,
  );

/** The CSL item type a subject's `rdf:type` classes and `z:itemType` give it. */
const typeOf = (dataset: Dataset.Dataset, subject: Term.Subject): Biblio.CslItemType => {
  const fromClass = Array.findFirst(
    CLASS_TO_TYPE,
    ([cls]) => Dataset.count(dataset, { subject, predicate: Vocab.rdf.type, object: cls }) > 0,
  );
  if (Option.isSome(fromClass)) return fromClass.value[1];
  const zoteroType = Option.flatMap(firstLiteral(dataset, subject, [z("itemType")]), (value) =>
    HashMap.get(ZOTERO_TYPE, value),
  );
  return Option.getOrElse(zoteroType, (): Biblio.CslItemType => "document");
};

/** Whether a subject is described as a record at all. */
const isRecordSubject = (dataset: Dataset.Dataset, subject: Term.Subject): boolean =>
  hasRecordClass(dataset, subject) ||
  (!hasHelperClass(dataset, subject) &&
    Option.isSome(
      firstLiteral(dataset, subject, [dcterms.title, dc.title, schema.name, z("itemType")]),
    ));

/**
 * The subjects a dataset describes as records, in dataset order.
 *
 * @since 0.8.0
 */
export const recordSubjects = (dataset: Dataset.Dataset): ReadonlyArray<Term.Subject> =>
  Array.filter(Dataset.subjects(dataset), (subject) => isRecordSubject(dataset, subject));

/** A branded identifier slot's object form when the value is `Some`. */
const optionalBrand = <K extends keyof Biblio.RecordIdentifiers>(
  key: K,
  value: Option.Option<NonNullable<Biblio.RecordIdentifiers[K]>>,
): Partial<Biblio.RecordIdentifiers> => (Option.isSome(value) ? { [key]: value.value } : {});

/** The record string fields the reader fills, all string-valued. */
type StringField =
  | "title-short"
  | "abstract"
  | "container-title"
  | "publisher"
  | "volume"
  | "issue"
  | "page"
  | "language"
  | "keyword"
  | "URL"
  | "genre"
  | "edition"
  | "number-of-pages";

/**
 * Reads one described subject of a dataset back into a {@link Biblio.BiblioRecord},
 * stamped with `source`. Total and lenient: every value is sanitised and
 * every identifier passes its decoder; `Option.none()` when the subject
 * carries neither a title, nor an identifier, nor a record class.
 *
 * @since 0.8.0
 */
export const recordFromDataset = (
  dataset: Dataset.Dataset,
  subject: Term.Subject,
  source: Biblio.ProvenanceSource,
  options: RdfReadOptions = { source },
): Option.Option<Biblio.BiblioRecord> => {
  const config: Settings = settings(options);
  const maxFieldLength = config.maxFieldLength;
  const title = textOf(dataset, subject, [dcterms.title, dc.title, schema.name], maxFieldLength);
  const doiLiteral = firstLiteral(
    dataset,
    subject,
    [bibo.doi, prism.doi, schema.identifier, dc.identifier],
    (value) => Option.isSome(decodeDoi(value)),
  );
  const doi: Option.Option<Doi> = Option.orElse(Option.flatMap(doiLiteral, decodeDoi), () =>
    Term.isNamedNode(subject) && subject.value.startsWith("https://doi.org/")
      ? decodeDoi(subject.value.slice("https://doi.org/".length))
      : Option.none(),
  );
  const isbn: Option.Option<Isbn> = Option.flatMap(
    firstLiteral(dataset, subject, [bibo.isbn, prism.isbn, schema.identifier, dc.identifier]),
    decodeIsbn,
  );
  const issn: Option.Option<Issn> = Option.flatMap(
    firstLiteral(dataset, subject, [bibo.issn, prism.issn, schema.identifier, dc.identifier]),
    decodeIssn,
  );
  const identifierTexts = Array.filterMap(
    Dataset.objectsOf(dataset, subject, dcterms.identifier),
    (object): Result.Result<string, void> =>
      Term.isLiteral(object) ? Result.succeed(object.value) : Result.failVoid,
  );
  const prefixedIdentifier = (prefix: string) =>
    Option.flatMap(
      Array.findFirst(identifierTexts, (identifierText) => identifierText.startsWith(prefix)),
      (value) => Option.some(value.slice(prefix.length)),
    );
  const pmid: Option.Option<Pmid> = Option.flatMap(prefixedIdentifier("PMID: "), decodePmid);
  const pmcid: Option.Option<Pmcid> = Option.flatMap(prefixedIdentifier("PMCID: "), decodePmcid);
  const arxiv: Option.Option<Arxiv> = Option.flatMap(prefixedIdentifier("arXiv: "), decodeArxiv);
  if (
    Option.isNone(title) &&
    Option.isNone(doi) &&
    Option.isNone(isbn) &&
    !hasRecordClass(dataset, subject)
  ) {
    return Option.none();
  }
  const record: Types.Mutable<Biblio.BiblioRecord> = {
    type: typeOf(dataset, subject),
    identifiers: {
      ...optionalBrand("doi", doi),
      ...optionalBrand("isbn", isbn),
      ...optionalBrand("issn", issn),
      ...optionalBrand("pmid", pmid),
      ...optionalBrand("pmcid", pmcid),
      ...optionalBrand("arxiv", arxiv),
    },
    provenance: { source },
  };
  const setString = (key: StringField, value: Option.Option<string>): void => {
    if (Option.isSome(value)) record[key] = value.value;
  };
  if (Option.isSome(title)) record.title = title.value;
  const year = Option.flatMap(
    firstLiteral(dataset, subject, [dcterms.issued, dc.date, schema.datePublished]),
    (value) => {
      const match = /\b(\d{4})\b/.exec(value);
      return match === null ? Option.none() : Biblio.sanitiseYear(match[1] ?? "");
    },
  );
  if (Option.isSome(year)) record.issued = { "date-parts": [[year.value]] };
  setString("title-short", textOf(dataset, subject, [schema.alternateName], maxFieldLength));
  setString(
    "abstract",
    textOf(
      dataset,
      subject,
      [dcterms.abstract, schema.description, dc.description],
      maxFieldLength,
    ),
  );
  setString(
    "container-title",
    Option.orElse(textOf(dataset, subject, [prism.publicationName], maxFieldLength), () =>
      firstNodeName(dataset, Dataset.objectsOf(dataset, subject, schema.isPartOf), maxFieldLength),
    ),
  );
  setString(
    "publisher",
    Option.orElse(textOf(dataset, subject, [dcterms.publisher, dc.publisher], maxFieldLength), () =>
      firstNodeName(dataset, Dataset.objectsOf(dataset, subject, schema.publisher), maxFieldLength),
    ),
  );
  setString("volume", textOf(dataset, subject, [bibo.volume, prism.volume], maxFieldLength));
  setString("issue", textOf(dataset, subject, [bibo.issue, prism.number], maxFieldLength));
  setString(
    "page",
    Option.orElse(textOf(dataset, subject, [bibo.pages], maxFieldLength), () => {
      const start = firstLiteral(dataset, subject, [prism.startingPage, schema.pageStart]);
      const end = firstLiteral(dataset, subject, [prism.endingPage, schema.pageEnd]);
      return Option.isSome(start) && Option.isSome(end)
        ? Option.some(`${start.value}-${end.value}`)
        : Option.none();
    }),
  );
  setString(
    "language",
    textOf(dataset, subject, [dcterms.language, schema.inLanguage], maxFieldLength),
  );
  setString("keyword", textOf(dataset, subject, [schema.keywords, dc.subject], maxFieldLength));
  setString("URL", textOf(dataset, subject, [schema.url], maxFieldLength));
  setString("genre", textOf(dataset, subject, [schema.genre], maxFieldLength));
  setString(
    "edition",
    textOf(dataset, subject, [bibo.edition, schema.bookEdition], maxFieldLength),
  );
  setString("number-of-pages", textOf(dataset, subject, [bibo.numPages], maxFieldLength));
  const setNames = (
    key: "author" | "editor" | "translator" | "contributor",
    value: Option.Option<ReadonlyArray<Biblio.CslName>>,
  ): void => {
    if (Option.isSome(value)) record[key] = value.value;
  };
  setNames(
    "author",
    namesOf(dataset, subject, [schema.author, dcterms.creator, dc.creator], config),
  );
  setNames("editor", namesOf(dataset, subject, [schema.editor], config));
  setNames("translator", namesOf(dataset, subject, [schema.translator], config));
  setNames(
    "contributor",
    namesOf(dataset, subject, [schema.contributor, dcterms.contributor, dc.contributor], config),
  );
  return Option.some(record);
};

/**
 * Reads every record a dataset describes into {@link ParseOutcome}s, in
 * dataset order, under the parse mode: `import` keeps a described subject
 * only with a title and an ISBN or DOI, `lenient` keeps every one.
 *
 * @since 0.8.0
 */
export const recordsFromDataset = (
  dataset: Dataset.Dataset,
  options: RdfReadOptions,
): ParseOutcome[] => {
  const config = settings(options);
  const [subjects, truncated] = capped(recordSubjects(dataset), config);
  const outcomes = Array.filterMap(subjects, (subject): Result.Result<ParseOutcome, void> => {
    const record = recordFromDataset(dataset, subject, options.source, options);
    if (Option.isNone(record)) return Result.failVoid;
    if (!config.lenient) {
      if (record.value.title === undefined) return Result.succeed(skipped("no-title"));
      const { isbn, doi } = record.value.identifiers;
      if (isbn === undefined && doi === undefined) return Result.succeed(skipped("no-identifier"));
    }
    return Result.succeed(parsed(record.value));
  });
  return endOutcomes(outcomes, truncated);
};

// ── Turtle / JSON-LD documents ───────────────────────────────────────────

/**
 * Serialises records as a Turtle document, one described node each, with
 * the bibliographic prefixes declared.
 *
 * @since 0.8.0
 */
export const toTurtle = (
  records: Iterable<Biblio.BiblioRecord>,
  options: RdfWriteOptions = {},
): Effect.Effect<string, Serialization.RdfSerializeError> =>
  Turtle.serialize(
    recordsToDataset(records, options),
    withBaseIri({ prefixes: PrefixMap.make(PREFIXES) }, Option.fromUndefinedOr(options.baseIri)),
  );

/**
 * Parses a Turtle document into per-record {@link ParseOutcome}s. Invalid
 * Turtle is one `malformed` outcome; input over the cap one `too-large`.
 * Never fails: both cases are outcomes.
 *
 * @since 0.8.0
 */
export const fromTurtle = (
  content: string,
  options: RdfReadOptions,
): Effect.Effect<ParseOutcome[]> => {
  const config = settings(options);
  if (content.length > config.maxInputLength) return Effect.succeed([skipped("too-large")]);
  return Turtle.parse(content, withBaseIri({}, Option.fromUndefinedOr(options.baseIri))).pipe(
    Effect.map((result) => recordsFromDataset(result.dataset, options)),
    Effect.orElseSucceed(() => [skipped("malformed")]),
  );
};

/**
 * Serialises records as a compacted JSON-LD document (`application/ld+json`)
 * with the bibliographic `@context`.
 *
 * @since 0.8.0
 */
export const toJsonLd = (
  records: Iterable<Biblio.BiblioRecord>,
  options: RdfWriteOptions = {},
): Effect.Effect<string, Serialization.RdfSerializeError> =>
  JsonLd.serialize(
    recordsToDataset(records, options),
    withBaseIri(
      { context: JSONLD_CONTEXT, prefixes: PrefixMap.make(PREFIXES) },
      Option.fromUndefinedOr(options.baseIri),
    ),
  );

/**
 * Parses a JSON-LD document into per-record {@link ParseOutcome}s. Invalid
 * JSON or JSON-LD is one `malformed` outcome; input over the cap one
 * `too-large`. Never fails: both cases are outcomes.
 *
 * @since 0.8.0
 */
export const fromJsonLd = (
  content: string,
  options: RdfReadOptions,
): Effect.Effect<ParseOutcome[]> => {
  const config = settings(options);
  if (content.length > config.maxInputLength) return Effect.succeed([skipped("too-large")]);
  return JsonLd.parse(content, { base: Option.fromUndefinedOr(options.baseIri) }).pipe(
    Effect.map((result) => recordsFromDataset(result.dataset, options)),
    Effect.orElseSucceed(() => [skipped("malformed")]),
  );
};
