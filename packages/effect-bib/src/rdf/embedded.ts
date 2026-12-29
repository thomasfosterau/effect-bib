/**
 * RDFa and Microdata embedded in an HTML page, read through effect-rdf's
 * `./structured` (which also merges any embedded JSON-LD blocks), and mapped
 * to {@link BiblioRecord}s through the shared `./rdf` dataset mapping — the
 * RDF side of the page-metadata readers, kept behind `./rdf` so the root
 * entry stays light. Total like every reader: over-cap input is one
 * `too-large` outcome, unparsable HTML one `malformed`.
 *
 * @copyright Thomas Foster
 * @module effect-bib/rdf/embedded
 * @since 0.8.0
 */

import * as Effect from "effect/Effect";
import { Dataset, Serialization } from "@thomasfosterau/effect-rdf";
import { Structured } from "@thomasfosterau/effect-rdf/structured";
import type * as Types from "effect/Types";
import type { BiblioRecord, ProvenanceSource } from "../Record.ts";
import { type ParseOptions, type ParseOutcome, settings, skipped } from "../read/shared.ts";
import { type RdfReadOptions, recordsFromDataset } from "./dataset.ts";

/**
 * Options for the embedded-RDF readers: the parse mode and bounds, the
 * page's URL as the base IRI, and the `source` to stamp (default `html`,
 * citation metadata embedded in a web page).
 *
 * @since 0.8.0
 */
export interface EmbeddedRdfOptions extends ParseOptions {
  readonly url?: string;
  readonly source?: ProvenanceSource;
}

/**
 * Reads everything an HTML page carries as structured data — its RDFa, its
 * Microdata and its JSON-LD blocks — into one RDF dataset, resolving
 * relative IRIs against `options.url`.
 *
 * @since 0.8.0
 */
export const extractEmbeddedRdf = (
  html: string,
  options: Pick<EmbeddedRdfOptions, "url"> = {},
): Effect.Effect<Dataset.Dataset, Serialization.RdfParseError> =>
  Effect.map(
    Structured.extractAll(html, { baseIri: options.url ?? "" }),
    (result) => result.dataset,
  );

/**
 * Reads a page's embedded RDFa / Microdata / JSON-LD into per-record
 * {@link ParseOutcome}s, in dataset order, under the parse mode: `import`
 * keeps a described node only with a title and an ISBN or DOI, `lenient`
 * keeps every described node. Input over the cap is one `too-large` outcome,
 * unparsable HTML one `malformed`. Never fails: both cases are outcomes.
 *
 * @since 0.8.0
 */
export const parseEmbeddedRdf = (
  html: string,
  options: EmbeddedRdfOptions = {},
): Effect.Effect<ParseOutcome[]> => {
  const config = settings(options);
  if (html.length > config.maxInputLength) return Effect.succeed([skipped("too-large")]);
  const readOptions: Types.Mutable<RdfReadOptions> = {
    ...options,
    source: options.source ?? "html",
  };
  if (options.url !== undefined) readOptions.baseIri = options.url;
  return extractEmbeddedRdf(html, options).pipe(
    Effect.map((dataset) => recordsFromDataset(dataset, readOptions)),
    Effect.orElseSucceed(() => [skipped("malformed")]),
  );
};

/**
 * Reads a page's embedded RDFa / Microdata / JSON-LD straight into records
 * (lenient mode), for a `byUrl`-style page lookup; empty when the page
 * describes no record.
 *
 * @since 0.8.0
 */
export const embeddedRdfRecords = (
  html: string,
  options: EmbeddedRdfOptions = {},
): Effect.Effect<BiblioRecord[]> =>
  Effect.map(parseEmbeddedRdf(html, { ...options, mode: "lenient" }), (outcomes) =>
    outcomes.flatMap((outcome) => (outcome.outcome === "parsed" ? [outcome.record] : [])),
  );
