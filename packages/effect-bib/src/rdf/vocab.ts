/**
 * The bibliographic RDF vocabularies the `./rdf` entry reads and writes:
 * Zotero's `bib:` / `z:`, Dublin Core elements and terms, FOAF, PRISM, BIBO,
 * FaBiO, schema.org and the SHACL namespace, as effect-rdf namespaces.
 *
 * @copyright Thomas Foster
 * @module effect-bib/rdf/vocab
 * @since 0.8.0
 */

import { Namespace } from "@thomasfosterau/effect-rdf";

/**
 * The Dublin Core elements vocabulary (`dc:`), as Zotero RDF writes it.
 *
 * @since 0.8.0
 */
export const dc = Namespace.vocabulary("http://purl.org/dc/elements/1.1/", [
  "title",
  "creator",
  "contributor",
  "publisher",
  "date",
  "identifier",
  "subject",
  "description",
  "language",
  "type",
  "relation",
  "format",
  "source",
]);

/**
 * Dublin Core terms (`dcterms:`), the standard publication vocabulary.
 *
 * @since 0.8.0
 */
export const dcterms = Namespace.vocabulary("http://purl.org/dc/terms/", [
  "title",
  "creator",
  "contributor",
  "publisher",
  "issued",
  "date",
  "identifier",
  "abstract",
  "language",
  "isPartOf",
  "subject",
  "description",
  "type",
]);

/**
 * FOAF (`foaf:`), for person nodes in Zotero RDF.
 *
 * @since 0.8.0
 */
export const foaf = Namespace.vocabulary("http://xmlns.com/foaf/0.1/", [
  "Person",
  "name",
  "givenName",
  "familyName",
  "firstName",
  "lastName",
  "surname",
]);

/**
 * The PRISM basic vocabulary (`prism:`).
 *
 * @since 0.8.0
 */
export const prism = Namespace.vocabulary("http://prismstandard.org/namespaces/basic/2.0/", [
  "doi",
  "isbn",
  "issn",
  "volume",
  "number",
  "startingPage",
  "endingPage",
  "publicationName",
]);

/**
 * The biblio ontology (`bib:`), Zotero RDF's item classes.
 *
 * @since 0.8.0
 */
export const bib = Namespace.vocabulary("http://purl.org/net/biblio#", [
  "Document",
  "Article",
  "Book",
  "BookSection",
  "ConferencePaper",
  "Report",
  "Thesis",
  "WebPage",
]);

const zotero = Namespace.make("http://www.zotero.org/namespaces/export#");

export {
  /**
   * Zotero's export namespace (`z:`); `z:itemType` carries the Zotero item type
   * as a literal (`journalArticle`, `bookSection`, …).
   *
   * @since 0.8.0
   */
  zotero as z,
};

/**
 * The BIBO ontology (`bibo:`).
 *
 * @since 0.8.0
 */
export const bibo = Namespace.vocabulary("http://purl.org/ontology/bibo/", [
  "Document",
  "Article",
  "AcademicArticle",
  "Book",
  "BookSection",
  "Report",
  "Thesis",
  "WebPage",
  "doi",
  "isbn",
  "issn",
  "volume",
  "issue",
  "pages",
  "numPages",
  "publisher",
  "edition",
]);

/**
 * The FaBiO ontology (`fabio:`).
 *
 * @since 0.8.0
 */
export const fabio = Namespace.vocabulary("http://purl.org/spar/fabio/", [
  "Expression",
  "JournalArticle",
  "Book",
  "BookChapter",
  "ConferencePaper",
  "Report",
  "Thesis",
]);

/**
 * schema.org (`schema:`), the JSON-LD publication vocabulary.
 *
 * @since 0.8.0
 */
export const schema = Namespace.vocabulary("https://schema.org/", [
  "Dataset",
  "CreativeWork",
  "ScholarlyArticle",
  "Book",
  "Chapter",
  "Thesis",
  "WebPage",
  "Periodical",
  "Person",
  "Organization",
  "name",
  "alternateName",
  "author",
  "editor",
  "translator",
  "contributor",
  "publisher",
  "isPartOf",
  "issn",
  "identifier",
  "datePublished",
  "description",
  "inLanguage",
  "url",
  "keywords",
  "genre",
  "bookEdition",
  "pageStart",
  "pageEnd",
]);

/**
 * The SHACL vocabulary (`sh:`), for the shapes in `shacl.ts`.
 *
 * @since 0.8.0
 */
export const sh = Namespace.vocabulary("http://www.w3.org/ns/shacl#", [
  "NodeShape",
  "targetClass",
  "property",
  "path",
  "minCount",
  "datatype",
  "nodeKind",
  "BlankNodeOrIRI",
]);
