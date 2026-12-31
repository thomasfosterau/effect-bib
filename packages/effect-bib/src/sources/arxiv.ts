/**
 * arXiv by id, through the DOI arXiv registers with DataCite for every
 * article. arXiv's own API is not used: its terms allow one request in three
 * seconds over all of a client's machines.
 *
 * @copyright Thomas Foster
 * @module effect-bib/sources/arxiv
 * @since 0.6.0
 */

import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { type HttpClient } from "effect/http";
import { Arxiv, Doi } from "../Identifiers.ts";
import { type BiblioRecord } from "../Record.ts";
import { type DoiCslOptions, lookupDoiCsl } from "./doi.ts";
import { type LookupFailed } from "./errors.ts";

/** An id as its DOI has it: with no version, and no subject class (`math.GT/0309136`). */
const articleId = (id: Arxiv): Arxiv =>
  Arxiv.make(id.replace(/v\d+$/, "").replace(/\.[A-Z]{2}\//, "/"));

/**
 * Resolves an arXiv id by content negotiation for its DOI
 * (`10.48550/arXiv.<id>`). The record describes the latest version, whatever
 * version the id names, so it carries the id without one. `Option.none()` on
 * a clean 404.
 *
 * @since 0.6.0
 */
export const lookupArxiv: (
  client: HttpClient.HttpClient,
  id: Arxiv,
  options?: DoiCslOptions,
) => Effect.Effect<Option.Option<BiblioRecord>, LookupFailed> = Effect.fn("lookupArxiv")(function* (
  client: HttpClient.HttpClient,
  id: Arxiv,
  options: DoiCslOptions = {},
) {
  const arxiv = articleId(id);
  const found = yield* lookupDoiCsl(client, Doi.make(`10.48550/arxiv.${arxiv}`), options);

  return Option.map(found, (record) => ({
    ...record,
    identifiers: { ...record.identifiers, arxiv },
    provenance: {
      source: "csl-json" as const,
      retrievedBy: { identifierType: "arxiv", identifier: arxiv, endpoint: "https://doi.org" },
    },
  }));
});
