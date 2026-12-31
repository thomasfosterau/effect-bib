/**
 * Zotero RDF (the "Export Collection → Zotero RDF" format): RDF/XML over the
 * `bib:`, `z:`, `dc:`, `foaf:` and `prism:` vocabularies. Import reads every
 * described item into a {@link BiblioRecord} through the shared dataset
 * mapping; export writes records back as `bib:` items. Both are total:
 * malformed RDF/XML is one `malformed` outcome, never a throw.
 *
 * @copyright Thomas Foster
 * @module effect-bib/rdf/zotero
 * @since 0.8.0
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Types from "effect/Types";
import { PrefixMap, Serialization, Term, Vocab } from "@thomasfosterau/effect-rdf";
import { RdfXml } from "@thomasfosterau/effect-rdf/rdfxml";
import {
  type BiblioRecord,
  type CslItemType,
  cslNameDisplay,
  type ProvenanceSource,
  sanitiseText,
} from "../Record.ts";
import { type ParseOptions, type ParseOutcome, settings, skipped } from "../read/shared.ts";
import { type RdfReadOptions, recordSubject, recordsFromDataset } from "./dataset.ts";
import { bib, dc, dcterms, foaf, prism, z } from "./vocab.ts";

/**
 * Options for the Zotero RDF reader: the parse mode and bounds, the base
 * IRI, and the {@link ProvenanceSource} to stamp (default `csl-json`, the
 * Zotero export channel).
 *
 * @since 0.8.0
 */
export interface ZoteroRdfOptions extends ParseOptions {
  readonly baseIri?: string;
  readonly source?: ProvenanceSource;
}

/** The prefixes a Zotero RDF serialisation declares. */
const ZOTERO_PREFIXES = {
  rdf: Vocab.rdf.base,
  dc: dc.base,
  dcterms: dcterms.base,
  foaf: foaf.base,
  prism: prism.base,
  bib: bib.base,
  z: z.base,
} as const;

/** The `bib:` class a CSL item type exports as. */
const TYPE_TO_BIB: Readonly<Partial<Record<CslItemType, Term.NamedNode>>> = {
  "article-journal": bib.Article,
  book: bib.Book,
  chapter: bib.BookSection,
  "paper-conference": bib.ConferencePaper,
  thesis: bib.Thesis,
  report: bib.Report,
  webpage: bib.WebPage,
};

/** The `z:itemType` literal a CSL item type exports as. */
const TYPE_TO_ZOTERO: Readonly<Partial<Record<CslItemType, string>>> = {
  "article-journal": "journalArticle",
  book: "book",
  chapter: "bookSection",
  "paper-conference": "conferencePaper",
  thesis: "thesis",
  report: "report",
  webpage: "webpage",
};

/**
 * Parses a Zotero RDF (RDF/XML) document into per-item {@link ParseOutcome}s,
 * in document order, under the parse mode: `import` keeps an item only with
 * a title and an ISBN or DOI, `lenient` keeps every described item. Invalid
 * XML or RDF is one `malformed` outcome; input over the cap one `too-large`.
 * Never fails: both cases are outcomes.
 *
 * @since 0.8.0
 */
export const parseZoteroRdf = (
  content: string,
  options: ZoteroRdfOptions = {},
): Effect.Effect<ParseOutcome[]> => {
  const config = settings(options);
  if (content.length > config.maxInputLength) return Effect.succeed([skipped("too-large")]);
  const readOptions: RdfReadOptions = { ...options, source: options.source ?? "csl-json" };
  const parseOptions: Types.Mutable<RdfXml.ParseOptions> = {};
  if (options.baseIri !== undefined) parseOptions.baseIri = options.baseIri;
  return RdfXml.parse(content, parseOptions).pipe(
    Effect.map((result) => recordsFromDataset(result.dataset, readOptions)),
    Effect.orElseSucceed(() => [skipped("malformed")]),
  );
};

/**
 * Maps one {@link BiblioRecord} to Zotero RDF quads: a `bib:` item typed by
 * its CSL type (with a `z:itemType` literal), `dc:title`, `dc:creator`
 * `foaf:Person` nodes, `dc:date`, `dc:publisher`, `dc:identifier` for the
 * DOI, and PRISM volume / issue / pages.
 *
 * @since 0.8.0
 */
export const recordToZoteroQuads = (record: BiblioRecord): ReadonlyArray<Term.Quad> => {
  const subject = recordSubject(record);
  const quads: Array<Term.Quad> = [];
  quads.push(Term.quad(subject, Vocab.rdf.type, TYPE_TO_BIB[record.type] ?? bib.Document));
  const zoteroType = TYPE_TO_ZOTERO[record.type];
  if (zoteroType !== undefined)
    quads.push(Term.quad(subject, z("itemType"), Term.literal(zoteroType)));
  const text = (value: Option.Option<string>, ...predicates: readonly Term.Predicate[]): void => {
    const clean = Option.flatMap(value, sanitiseText);
    if (Option.isSome(clean)) {
      Array.forEach(predicates, (predicate) => {
        quads.push(Term.quad(subject, predicate, Term.literal(clean.value)));
      });
    }
  };
  text(Option.fromUndefinedOr(record.title), dc.title, dcterms.title);
  text(Option.fromUndefinedOr(record["container-title"]), prism.publicationName);
  text(Option.fromUndefinedOr(record.publisher), dc.publisher, dcterms.publisher);
  text(Option.fromUndefinedOr(record.volume), prism.volume);
  text(Option.fromUndefinedOr(record.issue), prism.number);
  if (record.page !== undefined) {
    const parts = record.page.split(/[–-]/);
    const first = Array.head(parts);
    const last = Array.last(parts);
    if (Option.isSome(first) && Option.isSome(last) && first.value !== last.value) {
      quads.push(Term.quad(subject, prism.startingPage, Term.literal(first.value)));
      quads.push(Term.quad(subject, prism.endingPage, Term.literal(last.value)));
    }
  }
  const { doi, isbn, issn } = record.identifiers;
  if (doi !== undefined) text(Option.some(doi), dc.identifier, prism.doi);
  if (isbn !== undefined) text(Option.some(isbn), dc.identifier);
  if (issn !== undefined) quads.push(Term.quad(subject, prism.issn, Term.literal(issn)));
  if (record.issued !== undefined) {
    const year = Option.flatMap(
      Option.flatMap(Option.fromUndefinedOr(record.issued["date-parts"]), (dp) => Array.get(dp, 0)),
      (part) => Array.get(part, 0),
    );
    if (Option.isSome(year))
      quads.push(Term.quad(subject, dc.date, Term.literal(String(year.value))));
  }
  Array.forEach(record.author ?? [], (name) => {
    const person = Term.blankNode();
    quads.push(Term.quad(subject, dc.creator, person));
    quads.push(Term.quad(person, Vocab.rdf.type, foaf.Person));
    const display = Option.flatMap(cslNameDisplay(name), sanitiseText);
    if (Option.isSome(display))
      quads.push(Term.quad(person, foaf.name, Term.literal(display.value)));
    const family = Option.flatMap(Option.fromUndefinedOr(name.family), sanitiseText);
    if (Option.isSome(family))
      quads.push(Term.quad(person, foaf.lastName, Term.literal(family.value)));
    const given = Option.flatMap(Option.fromUndefinedOr(name.given), sanitiseText);
    if (Option.isSome(given))
      quads.push(Term.quad(person, foaf.firstName, Term.literal(given.value)));
  });
  return quads;
};

/**
 * Serialises records as a Zotero RDF (RDF/XML) document, one `bib:` item each,
 * with the Zotero prefixes declared.
 *
 * @since 0.8.0
 */
export const toZoteroRdf = (
  records: Iterable<BiblioRecord>,
  options: { readonly baseIri?: string } = {},
): Effect.Effect<string, Serialization.RdfSerializeError> => {
  const serializeOptions: Types.Mutable<RdfXml.SerializeOptions> = {
    prefixes: PrefixMap.make(ZOTERO_PREFIXES),
  };
  if (options.baseIri !== undefined) serializeOptions.baseIri = options.baseIri;
  return RdfXml.serialize(
    Array.flatMap(Array.fromIterable(records), recordToZoteroQuads),
    serializeOptions,
  );
};
