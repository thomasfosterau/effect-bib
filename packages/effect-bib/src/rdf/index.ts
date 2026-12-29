/**
 * The RDF half of the toolkit, on `@thomasfosterau/effect-rdf` (an optional
 * peer, like effect-parse): Zotero RDF import/export, `BiblioRecord` ↔ RDF
 * `Dataset` mappings over BIBO / FaBiO / Dublin Core terms / PRISM /
 * schema.org as JSON-LD and Turtle with SHACL validation, DOI content
 * negotiation for `text/turtle` and `application/ld+json`, and RDFa /
 * Microdata embedded page metadata. It is its own entry point — like
 * `./Sources` it reaches `effect/http` (the DOI lookups) and effect-rdf — so
 * the root entry stays free of both.
 *
 * @module effect-bib/rdf
 * @since 0.8.0
 * @example
 * ```ts
 * import * as assert from "node:assert";
 * import * as Effect from "effect/Effect";
 * import { Dataset, Zotero } from "@thomasfosterau/effect-bib/rdf";
 * import { decodeDoi } from "@thomasfosterau/effect-bib/Identifiers";
 *
 * const doi = decodeDoi("10.1038/nature12373");
 * assert.ok(doi._tag === "Some");
 * const record = {
 *   type: "article-journal" as const,
 *   title: "An example article",
 *   issued: { "date-parts": [[2013]] },
 *   identifiers: { doi: doi.value },
 *   provenance: { source: "manual" as const },
 * };
 *
 * // Publish the record as Turtle and read it back.
 * const turtle = Effect.runSync(Dataset.toTurtle([record]));
 * const outcomes = Effect.runSync(Dataset.fromTurtle(turtle, { source: "csl-json" }));
 * assert.strictEqual(outcomes.length, 1);
 * const outcome = outcomes[0];
 * assert.ok(outcome !== undefined && outcome.outcome === "parsed");
 * assert.strictEqual(outcome.record.title, "An example article");
 *
 * // Zotero RDF round-trips the same way.
 * const rdfXml = Effect.runSync(Zotero.toZoteroRdf([record]));
 * assert.ok(rdfXml.includes("An example article"));
 * ```
 */

/** @since 0.8.0 */
export * as Dataset from "./dataset.ts";
/** @since 0.8.0 */
export * as Doi from "./doi.ts";
/** @since 0.8.0 */
export * as Embedded from "./embedded.ts";
/** @since 0.8.0 */
export * as Shacl from "./shacl.ts";
/** @since 0.8.0 */
export * as Vocab from "./vocab.ts";
/** @since 0.8.0 */
export * as Zotero from "./zotero.ts";
