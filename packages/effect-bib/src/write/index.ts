/**
 * The writers: records out as BibTeX / BibLaTeX ({@link toBibtex}), RIS
 * ({@link toRis}) and CSL YAML ({@link toCslYaml}); CSL-JSON is
 * {@link toCslJson}. Citation keys use the default generator or a compiled
 * {@link CitationKeyPattern}.
 *
 * @copyright Thomas Foster
 * @module effect-bib/write
 * @since 0.1.0
 */

export * from "./bibtex.ts";
export * from "./csl-yaml.ts";
export * from "./keys.ts";
/**
 * The LaTeX dialect runtime schema and type.
 *
 * @since 0.4.0
 */
export { LatexDialect } from "./latex.ts";
export * from "./ris.ts";
