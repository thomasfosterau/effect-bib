/**
 * The writers: records out as BibTeX / BibLaTeX ({@link toBibtex}), RIS
 * ({@link toRis}) and CSL YAML ({@link toCslYaml}); CSL-JSON is
 * {@link toCslJson}. Citation keys use the default generator or a compiled
 * {@link CitationKeyPattern}.
 *
 * @copyright Thomas Foster
 * @module effect-bib/Write
 * @since 0.1.0
 */

export * from "./write/bibtex.ts";
export * from "./write/csl-yaml.ts";
export * from "./write/keys.ts";
/**
 * The LaTeX dialect runtime schema and type.
 *
 * @since 0.4.0
 */
export { LatexDialect } from "./write/latex.ts";
export * from "./write/ris.ts";
