/**
 * The addresses of the services more than one module asks, and what it asks for.
 *
 * @copyright Thomas Foster
 * @module effect-bib/sources/endpoints
 * @since 0.6.0
 */

/**
 * @since 0.6.0
 */
export const CROSSREF_BASE = "https://api.crossref.org";

/**
 * @since 0.6.0
 */
export const OPENALEX_BASE = "https://api.openalex.org";

/**
 * The E-utilities, for PubMed.
 *
 * @since 0.6.0
 */
export const EUTILS_BASE = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils";

/**
 * The PMC ID Converter.
 *
 * @since 0.6.0
 */
export const IDCONV_BASE = "https://pmc.ncbi.nlm.nih.gov/tools/idconv/api/v1/articles";

/**
 * The OpenAlex work fields the normaliser reads; the rest of a work is long.
 *
 * @since 0.6.0
 */
export const OPENALEX_FIELDS =
  "doi,title,display_name,type,publication_year,primary_location,biblio,authorships";
