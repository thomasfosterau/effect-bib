/**
 * The pure, network-free half of the toolkit, one namespace per module, each
 * also importable through a subpath of the same name. Depends on `effect`
 * and, for the BibTeX parser, `@thomasfosterau/effect-parse`, never on
 * `effect/http`, so a browser bundle that imports it never loads the lookup
 * sources. `./Sources`, `./Xml` and `./Yaml` are entry points of their own,
 * and are not exported here.
 *
 * @module effect-bib
 * @since 0.1.0
 */

export * as CitationSyntax from "./CitationSyntax.ts";
export * as Dedup from "./Dedup.ts";
export * as Embedded from "./Embedded.ts";
export * as Highlights from "./Highlights.ts";
export * as Identifiers from "./Identifiers.ts";
export * as Parse from "./Parse.ts";
export * as Record from "./Record.ts";
export * as Render from "./Render.ts";
export * as Streaming from "./Streaming.ts";
export * as Write from "./Write.ts";
