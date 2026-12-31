/**
 * DOI content negotiation for the RDF media types, alongside
 * `byDoiCsl`'s CSL-JSON negotiation in `./Sources`: a DOI's metadata straight
 * from its registration agency through `https://doi.org`, asked for as
 * `text/turtle` or `application/ld+json`, parsed into a dataset and read into
 * a {@link BiblioRecord} through the shared `./rdf` mapping. The request
 * policy is the sources' own: the same agency redirect allow-list,
 * ten-second exchange and streamed body cap as `lookupDoiCsl`.
 *
 * @copyright Thomas Foster
 * @module effect-bib/rdf/doi
 * @since 0.8.0
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import { HttpClient, HttpClientRequest } from "effect/http";
import { Dataset, Serialization } from "@thomasfosterau/effect-rdf";
import { JsonLd } from "@thomasfosterau/effect-rdf/jsonld";
import { Turtle } from "@thomasfosterau/effect-rdf/turtle";
import type { Doi } from "../Identifiers.ts";
import { type BiblioRecord } from "../Record.ts";
import { MAX_INPUT_LENGTH, type ParsedEntry } from "../read/shared.ts";
import { LookupFailed, UnexpectedBodyReason } from "../sources/errors.ts";
import { failWithStatus, runExchange } from "../sources/exchange.ts";
import { fetchGuarded, readBoundedText, type ResolveAddresses } from "../sources/fetch-policy.ts";
import { recordsFromDataset } from "./dataset.ts";

/**
 * How the DOI RDF lookups follow redirects: an optional resolver that holds
 * every address a redirect host resolves to to the request policy, on top
 * of the agency allow-list.
 *
 * @since 0.8.0
 */
export interface DoiRdfOptions {
  readonly resolveAddresses?: ResolveAddresses;
}

/** The DOI resolver. */
const DOI_BASE = "https://doi.org";

/**
 * The hosts a content-negotiation redirect may lead to: the resolver and the
 * registration agencies' metadata services — the same allow-list as
 * `lookupDoiCsl` (`src/sources/doi.ts`). A redirect anywhere else is
 * refused, never followed.
 */
const AGENCY_HOSTS = HashSet.make(
  "doi.org",
  "api.crossref.org",
  "data.crossref.org",
  "api.datacite.org",
  "data.datacite.org",
  "data.medra.org",
  "data.jalc.org",
);

/** A redirect may lead only to an {@link AGENCY_HOSTS} host over `https`. */
const isAgencyHop = (url: URL): boolean =>
  url.protocol === "https:" && HashSet.has(AGENCY_HOSTS, url.hostname.toLowerCase());

/** Parses a negotiated body into a dataset, failing the lookup when it is not that syntax. */
const negotiateRdf = (
  client: HttpClient.HttpClient,
  url: string,
  parse: (text: string) => Effect.Effect<Dataset.Dataset, Serialization.RdfParseError>,
  resolveAddresses: Option.Option<ResolveAddresses>,
): Effect.Effect<Option.Option<BiblioRecord>, LookupFailed> => {
  const exchange = fetchGuarded(
    client,
    new URL(url),
    { source: "doi", allowHop: Option.some(isAgencyHop), resolveAddresses },
    ({ response }): Effect.Effect<Option.Option<BiblioRecord>, LookupFailed> => {
      if (response.status === 404) return Effect.succeedNone;
      if (response.status < 200 || response.status >= 300) return failWithStatus(response, "doi");
      return readBoundedText(response, MAX_INPUT_LENGTH, "doi").pipe(
        Effect.flatMap((text) =>
          parse(text).pipe(
            Effect.mapError(
              () =>
                new LookupFailed({
                  source: "doi",
                  reason: new UnexpectedBodyReason(),
                  description: "doi response was not parseable RDF",
                }),
            ),
            Effect.map((dataset) =>
              Option.map(
                Array.findFirst(
                  recordsFromDataset(dataset, { source: "csl-json" }),
                  (outcome): outcome is ParsedEntry => outcome.outcome === "parsed",
                ),
                (parsed) => parsed.record,
              ),
            ),
          ),
        ),
      );
    },
  );
  return runExchange(exchange, "doi");
};

/** Stamps a negotiated record with the DOI content negotiation it came through. */
const stampProvenance = (record: BiblioRecord, doi: Doi): BiblioRecord => ({
  ...record,
  provenance: {
    source: "csl-json",
    retrievedBy: { identifierType: "doi", identifier: doi, endpoint: DOI_BASE },
  },
});

/** Negotiates from the resolver and reads the body, stamped with the DOI it was retrieved by. */
const lookupDoiRdf = (
  client: HttpClient.HttpClient,
  doi: Doi,
  accept: string,
  parse: (text: string) => Effect.Effect<Dataset.Dataset, Serialization.RdfParseError>,
  options: DoiRdfOptions = {},
): Effect.Effect<Option.Option<BiblioRecord>, LookupFailed> => {
  const negotiating = client.pipe(HttpClient.mapRequest(HttpClientRequest.accept(accept)));
  // Each path segment percent-encoded: a DOI suffix may hold `#`, `?` or
  // `%`, which must not end the path upstream.
  const path = doi.split("/").map(encodeURIComponent).join("/");
  return negotiateRdf(
    negotiating,
    `${DOI_BASE}/${path}`,
    parse,
    Option.fromUndefinedOr(options.resolveAddresses),
  ).pipe(Effect.map(Option.map((record) => stampProvenance(record, doi))));
};

/**
 * Resolves a {@link Doi} by content negotiation at `doi.org`, as Turtle
 * (`Accept: text/turtle`), parsed and read into a {@link BiblioRecord}
 * (stamped `provenance.source: "csl-json"`, retrieved by `doi` from
 * `https://doi.org`). `Option.none()` on a clean 404 (an unregistered DOI)
 * or a body that describes no record; a {@link LookupFailed} on any other
 * upstream fault. Redirects follow the same agency allow-list and bounds as
 * `lookupDoiCsl`.
 *
 * @since 0.8.0
 */
export const lookupDoiTurtle: (
  client: HttpClient.HttpClient,
  doi: Doi,
  options?: DoiRdfOptions,
) => Effect.Effect<Option.Option<BiblioRecord>, LookupFailed> = (client, doi, options) =>
  lookupDoiRdf(
    client,
    doi,
    "text/turtle",
    (text) => Effect.map(Turtle.parse(text), (parseResult) => parseResult.dataset),
    options,
  );

/**
 * Resolves a {@link Doi} by content negotiation at `doi.org`, as JSON-LD
 * (`Accept: application/ld+json`), parsed and read into a
 * {@link BiblioRecord} like {@link lookupDoiTurtle}.
 *
 * @since 0.8.0
 */
export const lookupDoiJsonLd: (
  client: HttpClient.HttpClient,
  doi: Doi,
  options?: DoiRdfOptions,
) => Effect.Effect<Option.Option<BiblioRecord>, LookupFailed> = (client, doi, options) =>
  lookupDoiRdf(
    client,
    doi,
    "application/ld+json",
    (text) => Effect.map(JsonLd.parse(text), (parseResult) => parseResult.dataset),
    options,
  );
