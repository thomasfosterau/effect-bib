/**
 * The HttpClient-backed half of the toolkit: the composed
 * {@link BiblioLookup} service (ISBN via OpenLibrary, DOI via Crossref, PMID
 * via PubMed, arXiv ids via their DOIs,
 * title search via OpenAlex, a publisher page's embedded metadata by URL
 * under the library's request policy), its layers, the per-source lookup functions
 * and response schemas, and the typed error channel. Imports
 * `effect/http`, which is why it is its own entry point — the root
 * entry stays free of it.
 *
 * @module effect-bib/Sources
 * @since 0.1.0
 */

export * from "./sources/contact.ts";
export * from "./sources/crossref.ts";
export * from "./sources/doi.ts";
export * from "./sources/errors.ts";
export { type LookupLimit, type LookupRetry } from "./sources/exchange.ts";
export { type ResolveAddresses } from "./sources/fetch-policy.ts";
export * from "./sources/openalex.ts";
export * from "./sources/openlibrary.ts";
export * from "./sources/service.ts";
export * from "./sources/web.ts";
