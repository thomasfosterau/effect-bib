/**
 * The composed bibliographic identifier-lookup service — the single
 * {@link BiblioLookup} `Context.Service` every consumer depends on, over
 * Effect's `HttpClient`.
 *
 * **Contract shape.** The surface is CSL-native throughout: `byIsbnRecord` /
 * `byDoiRecord` / `byTitle` — `Option<BiblioRecord>` /
 * `Option<BiblioRecord>` / `readonly BiblioRecord[]`. `byTitle` returns
 * OpenAlex's ranked search candidates.
 *
 * **Sources.** `byIsbnRecord` resolves via OpenLibrary, `byDoiRecord` via
 * Crossref, `byDois` and `byTitle` via OpenAlex. Crossref stays the authority
 * for one DOI; OpenAlex answers for many, whichever agency registered them.
 * `byPmid` resolves via PubMed and `byArxiv` via the DOI arXiv registers.
 *
 * A clean upstream 404 is `Option.none()`; every other failure is the typed
 * {@link LookupError} channel. Both layers take the caller's
 * {@link LookupContact}, which identifies every request to the upstream
 * sources. {@link biblioLookupLayer} runs over the global `fetch`;
 * {@link biblioLookupClientLayer} takes any `HttpClient` from context, such
 * as your own client or a stub in tests.
 *
 * @copyright Thomas Foster
 * @module effect-bib/sources/service
 * @since 0.1.0
 */

import * as Array from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import {
  decodeArxiv,
  decodeDoi,
  decodeIsbn,
  decodePmcid,
  decodePmid,
  type Doi,
  type Pmcid,
} from "../Identifiers.ts";
import { type EmbeddedMetadata } from "../Embedded.ts";
import { type BiblioRecord } from "../Record.ts";
import { type LookupContact } from "./contact.ts";
import { InvalidIdentifier, type LookupError, type LookupSource } from "./errors.ts";
import {
  CurrentExchangePolicy,
  type LookupLimit,
  type LookupRetry,
  exchangePolicyOf,
} from "./exchange.ts";
import { lookupDoiCsl } from "./doi.ts";
import { crossrefDoiResolver, openAlexDoiResolver } from "./dois.ts";
import { lookupArxiv } from "./arxiv.ts";
import { requestRecord } from "./batching.ts";
import { convertPmcid, pubMedResolver } from "./pubmed.ts";
import { lookupOpenLibraryByIsbn } from "./openlibrary.ts";
import { searchOpenAlexByTitle, streamOpenAlexByTitle } from "./openalex.ts";
import { type ResolveAddresses } from "./fetch-policy.ts";
import { publishedLimits } from "./published-limits.ts";
import { lookupWebPage } from "./web.ts";

/**
 * The polite User-Agent for a contact: `product (mailto:email)`. Crossref's
 * etiquette asks callers to identify themselves this way; OpenLibrary
 * tolerates anonymous requests and OpenAlex also reads its own `mailto`
 * query parameter (added per-request in `openalex.ts`), but the same header
 * goes everywhere for consistency.
 */
const userAgent = (contact: LookupContact): string =>
  `${contact.product} (mailto:${contact.email})`;

/** An `http(s)` address, which `byUrl` then holds to the request policy. */
const decodeWebAddress = (raw: string): Option.Option<string> =>
  Option.filter(Option.some(raw.trim()), (value) => /^https?:\/\//i.test(value));

/** Decodes a DOI or fails with the public identifier error. */
const decodeDoiOrFail = Effect.fnUntraced(function* (raw: string) {
  const doi = decodeDoi(raw);
  if (Option.isNone(doi)) return yield* new InvalidIdentifier({ kind: "doi", value: raw });

  return doi.value;
});

/**
 * API keys for the services that take one. They are secrets: sent only to
 * the service each belongs to, and never put in an error, span or log.
 *
 * @since 0.6.0
 */
export interface LookupCredentials {
  /**
   * An OpenAlex API key, sent as `Authorization: Bearer`. A free one allows
   * 30 requests a second instead of 10, and ten times the daily budget.
   */
  readonly openAlexApiKey?: Redacted.Redacted;
  /**
   * An NCBI API key, for PubMed: 10 requests a second instead of 3. NCBI
   * takes it only as the `api_key` query parameter, so an `HttpClient` of
   * your own that logs request URLs would log it.
   */
  readonly ncbiApiKey?: Redacted.Redacted;
}

/**
 * Options for {@link biblioLookupLayer} and {@link biblioLookupClientLayer}.
 *
 * @since 0.1.0
 */
export interface BiblioLookupOptions {
  /**
   * Who is making the lookups; sent with every upstream request (only
   * `product`, without the email address, to the arbitrary hosts `byUrl`
   * reaches).
   */
  readonly contact: LookupContact;
  /**
   * Resolves a host to its addresses, so `byUrl` refuses a public name that
   * points at a private, loopback or link-local address. Supply it where the
   * runtime can resolve DNS (Node); a Worker cannot, and without it only the
   * URL itself is checked.
   */
  readonly resolveAddresses?: ResolveAddresses;
  /** API keys, for the services that take one. */
  readonly credentials?: LookupCredentials;
  /**
   * How fast each source may be asked, shared by every lookup through the
   * layer. Crossref, OpenAlex and PubMed have defaults, the limits they publish for
   * callers like you; naming one here replaces its defaults, and `{}` lifts
   * them. Any other source is limited only when named. `web` is one limit for
   * every site `byUrl` reaches, and `doi` one for `byDoiCsl`, whichever
   * agency answers.
   */
  readonly limits?: Partial<Record<LookupSource, LookupLimit>>;
  /**
   * Retries transient failures, waiting as long as a `Retry-After` asks.
   * Off when absent; `{}` turns it on with the defaults. Each request is
   * retried on its own, with a fresh ten-second timeout.
   */
  readonly retry?: LookupRetry;
}

/**
 * Identifier / title-lookup contract. Every `Option`-returning method
 * yields `Option.none()` for a clean upstream "not found" (HTTP 404), and
 * fails on the typed channel for a bad identifier
 * ({@link InvalidIdentifier}) or an upstream fault ({@link LookupFailed}).
 * `byTitle` never fails on an empty result set — a search with no matches
 * is a valid, non-error outcome, so it returns `[]` rather than
 * `Option.none()`.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import * as Effect from "effect/Effect"
 * import * as HashMap from "effect/HashMap"
 * import * as Layer from "effect/Layer"
 * import * as Option from "effect/Option"
 * import * as Stream from "effect/Stream"
 * import { BiblioLookup, biblioLookupLayer } from "@thomasfosterau/effect-bib/Sources"
 *
 * const program = Effect.gen(function* () {
 *   const lookup = yield* BiblioLookup
 *   return yield* lookup.byIsbnRecord("978-0-06-231609-7")
 * })
 *
 * // Production: over the global fetch, identified as your application.
 * // (Not run here — no network in docs.)
 * const lookupLayer = biblioLookupLayer({
 *   contact: { product: "my-app/1.0", email: "ops@example.org" },
 * })
 * export const live = program.pipe(Effect.provide(lookupLayer))
 *
 * // A test stub is just another implementation of the same service.
 * const stub = Layer.succeed(BiblioLookup, {
 *   byIsbnRecord: () => Effect.succeed(Option.none()),
 *   byDoiRecord: () => Effect.succeed(Option.none()),
 *   byDois: () => Effect.succeed(HashMap.empty()),
 *   byDoiCsl: () => Effect.succeed(Option.none()),
 *   byPmid: () => Effect.succeed(Option.none()),
 *   byArxiv: () => Effect.succeed(Option.none()),
 *   byIdentifier: () => Effect.succeed(Option.none()),
 *   byTitle: () => Effect.succeed([]),
 *   byTitleStream: () => Stream.empty,
 *   byUrl: () => Effect.succeed(Option.none()),
 * })
 * const found = await Effect.runPromise(program.pipe(Effect.provide(stub)))
 * assert.strictEqual(Option.isNone(found), true)
 * ```
 *
 * @since 0.1.0
 */
export class BiblioLookup extends Context.Service<
  BiblioLookup,
  {
    /** CSL-native ISBN lookup via OpenLibrary. */
    readonly byIsbnRecord: (
      isbn: string,
    ) => Effect.Effect<Option.Option<BiblioRecord>, LookupError>;
    /**
     * CSL-native DOI lookup via Crossref. Lookups made at the same moment
     * share a request.
     */
    readonly byDoiRecord: (doi: string) => Effect.Effect<Option.Option<BiblioRecord>, LookupError>;
    /**
     * Looks many DOIs up via OpenAlex, 100 to a request. The map is keyed by
     * the DOIs asked for and leaves out those not found. It fails if any of
     * its requests does.
     */
    readonly byDois: (
      dois: ReadonlyArray<Doi>,
    ) => Effect.Effect<HashMap.HashMap<Doi, BiblioRecord>, LookupError>;
    /**
     * DOI lookup by content negotiation at `doi.org`: CSL-JSON from whichever
     * agency registered the DOI (Crossref, DataCite, …).
     */
    readonly byDoiCsl: (doi: string) => Effect.Effect<Option.Option<BiblioRecord>, LookupError>;
    /**
     * PubMed lookup by PMID. Lookups made at the same moment share a
     * request, up to 200 to each.
     */
    readonly byPmid: (pmid: string) => Effect.Effect<Option.Option<BiblioRecord>, LookupError>;
    /**
     * arXiv lookup by id, through the DOI arXiv registers. The record
     * describes the latest version, whatever version the id names.
     */
    readonly byArxiv: (id: string) => Effect.Effect<Option.Option<BiblioRecord>, LookupError>;
    /**
     * Looks up a DOI, arXiv id, PMCID, PMID, ISBN or web address, whichever
     * the value is; anything else fails with `InvalidIdentifier`. A DOI
     * Crossref does not hold is asked for at `doi.org`, a PMCID through the
     * PMID or DOI it stands for, and a web address gives the page's record.
     * Digits alone read as a PMID, or an ISBN when they are one.
     */
    readonly byIdentifier: (
      value: string,
    ) => Effect.Effect<Option.Option<BiblioRecord>, LookupError>;
    /** CSL-native title search via OpenAlex, ranked by upstream relevance. */
    readonly byTitle: (query: string) => Effect.Effect<readonly BiblioRecord[], LookupError>;
    /**
     * Every candidate `byTitle` would rank, not only the first ten. Pages of
     * 100 are asked for as the stream is pulled, so take what you need:
     * `Stream.take(50)` makes one request. Past the first page OpenAlex
     * needs `credentials.openAlexApiKey`, and fails with a `Status` 401
     * without it.
     */
    readonly byTitleStream: (query: string) => Stream.Stream<BiblioRecord, LookupError>;
    /**
     * A publisher page's embedded citation metadata (the page record and its
     * COinS records), fetched under the library's request policy: a URL it
     * refuses (a private or local host, credentials, a non-default port, a
     * non-http(s) scheme) fails with `RefusedUrl` before any request.
     * Without the `resolveAddresses` option a host name is checked only as
     * written, so one that resolves to a private address is still fetched;
     * with it, the check is not pinned to the connection (DNS rebinding),
     * which only a transport that checks at connect time closes.
     */
    readonly byUrl: (url: string) => Effect.Effect<Option.Option<EmbeddedMetadata>, LookupError>;
  }
>()("@thomasfosterau/effect-bib/BiblioLookup") {}

/**
 * Builds the {@link BiblioLookup} service over an `HttpClient`. Wrapped by
 * {@link biblioLookupClientLayer} (which tests drive with a stub client)
 * and {@link biblioLookupLayer} (production, over the global fetch); not
 * exported because both layers live in this module.
 */
// Kept local: the package depends on nothing but `effect`.
const makeBiblioLookup = Effect.fnUntraced(function* ({
  contact,
  resolveAddresses,
  credentials,
  limits = {},
  retry,
}: BiblioLookupOptions) {
  const openAlexApiKey = Option.fromUndefinedOr(credentials?.openAlexApiKey);
  const ncbiApiKey = Option.fromUndefinedOr(credentials?.ncbiApiKey);
  const policy = yield* exchangePolicyOf({
    limits,
    published: publishedLimits({
      hasEmail: String.isNonEmpty(contact.email.trim()),
      hasOpenAlexKey: Option.isSome(openAlexApiKey),
      hasNcbiKey: Option.isSome(ncbiApiKey),
    }),
    retry: Option.fromUndefinedOr(retry),
  });
  const underPolicy = Effect.provideService(CurrentExchangePolicy, policy);
  const baseClient = yield* HttpClient.HttpClient;
  // `byUrl` reaches hosts the caller names, so it sends the product alone,
  // never the contact email, and reads every status itself.
  const pageClient = baseClient.pipe(
    HttpClient.mapRequest(HttpClientRequest.setHeader("user-agent", contact.product)),
  );
  const client = baseClient.pipe(
    HttpClient.mapRequest((request) =>
      request.pipe(
        HttpClientRequest.setHeader("user-agent", userAgent(contact)),
        HttpClientRequest.acceptJson,
      ),
    ),
    // Raise a `StatusCodeError` for any non-2xx response. `HttpClient`
    // does NOT fail on status codes by default, so without this a 404 or
    // 5xx that still carries a JSON body would decode against the
    // (deliberately lenient) schemas and look like an empty success. The
    // error is re-classified in `jsonGet` (`sources/http.ts`): 404 →
    // `Option.none` (a clean "not found"), anything else → a typed
    // `LookupFailed`.
    HttpClient.filterStatusOk,
  );

  const openAlexClient = Option.match(openAlexApiKey, {
    onNone: () => client,
    onSome: (key) => HttpClient.mapRequest(client, HttpClientRequest.bearerToken(key)),
  });
  const crossrefDois = crossrefDoiResolver(client);
  const openAlexDois = openAlexDoiResolver(openAlexClient, contact);

  const pubMed = pubMedResolver(client, contact, ncbiApiKey);
  const hopOptions = resolveAddresses === undefined ? {} : { resolveAddresses };

  const byIsbnRecord = Effect.fn("BiblioLookup.byIsbnRecord")(function* (raw: string) {
    const isbn = decodeIsbn(raw);
    if (Option.isNone(isbn)) return yield* new InvalidIdentifier({ kind: "isbn", value: raw });
    return yield* lookupOpenLibraryByIsbn(client, isbn.value);
  }, underPolicy);

  const byDoiRecord = Effect.fn("BiblioLookup.byDoiRecord")(function* (raw: string) {
    const doi = yield* decodeDoiOrFail(raw);
    return yield* requestRecord(doi, crossrefDois);
  }, underPolicy);

  const byDois = Effect.fn("BiblioLookup.byDois")(function* (raw: ReadonlyArray<Doi>) {
    const dois = yield* Effect.forEach(raw, decodeDoiOrFail, { concurrency: 1 });
    const found = yield* Effect.forEach(
      dois,
      (doi) =>
        Effect.map(
          requestRecord(doi, openAlexDois),
          Option.map((record) => [doi, record] as const),
        ),
      { concurrency: "unbounded" },
    );

    return HashMap.fromIterable(Array.getSomes(found));
  }, underPolicy);

  const byDoiCsl = Effect.fn("BiblioLookup.byDoiCsl")(function* (raw: string) {
    const doi = yield* decodeDoiOrFail(raw);
    return yield* lookupDoiCsl(client, doi, hopOptions);
  }, underPolicy);

  const byPmid = Effect.fn("BiblioLookup.byPmid")(function* (raw: string) {
    const pmid = decodePmid(raw);
    if (Option.isNone(pmid)) return yield* new InvalidIdentifier({ kind: "pmid", value: raw });
    return yield* requestRecord(pmid.value, pubMed);
  }, underPolicy);

  const byArxiv = Effect.fn("BiblioLookup.byArxiv")(function* (raw: string) {
    const id = decodeArxiv(raw);
    if (Option.isNone(id)) return yield* new InvalidIdentifier({ kind: "arxiv", value: raw });
    return yield* lookupArxiv(client, id.value, hopOptions);
  }, underPolicy);

  const byTitle = Effect.fn("BiblioLookup.byTitle")(function* (query: string) {
    return yield* searchOpenAlexByTitle(openAlexClient, query, contact);
  }, underPolicy);

  const byTitleStream = (query: string) =>
    streamOpenAlexByTitle(openAlexClient, query, contact).pipe(
      Stream.withSpan("BiblioLookup.byTitleStream"),
      Stream.provideService(CurrentExchangePolicy, policy),
    );

  const byUrl = Effect.fn("BiblioLookup.byUrl")(function* (url: string) {
    return yield* lookupWebPage(pageClient, url, hopOptions);
  }, underPolicy);

  /** A DOI's record from Crossref, else from whichever agency registered it. */
  const byAnyDoi = Effect.fnUntraced(function* (doi: Doi) {
    const record = yield* byDoiRecord(doi);

    return Option.isSome(record) ? record : yield* byDoiCsl(doi);
  });

  /** A PMC article's record: PubMed's, else its DOI's. */
  const byPmcid = Effect.fnUntraced(function* (pmcid: Pmcid) {
    const { pmid, doi } = yield* convertPmcid(client, pmcid, contact);
    const record = yield* Effect.transposeOption(Option.map(pmid, byPmid));

    if (Option.isSome(Option.flatten(record))) return Option.flatten(record);
    return Option.flatten(yield* Effect.transposeOption(Option.map(doi, byAnyDoi)));
  });

  const byIdentifier = Effect.fn("BiblioLookup.byIdentifier")(function* (raw: string) {
    // No two decoders accept the same value, except that a `doi.org` or
    // `arxiv.org` address is also a web address, which is why that is last.
    const lookup = Option.firstSomeOf([
      Option.map(decodeDoi(raw), byAnyDoi),
      Option.map(decodeArxiv(raw), byArxiv),
      Option.map(decodePmcid(raw), byPmcid),
      Option.map(decodeIsbn(raw), byIsbnRecord),
      Option.map(decodePmid(raw), byPmid),
      Option.map(decodeWebAddress(raw), (url) =>
        Effect.map(
          byUrl(url),
          Option.flatMap(({ page }) => page),
        ),
      ),
    ]);
    if (Option.isNone(lookup)) return yield* new InvalidIdentifier({ kind: "unknown", value: raw });
    return yield* lookup.value;
  }, underPolicy);

  return {
    byIsbnRecord,
    byDoiRecord,
    byDois,
    byDoiCsl,
    byPmid,
    byArxiv,
    byIdentifier,
    byTitle,
    byTitleStream,
    byUrl,
  } as const;
});

/**
 * {@link BiblioLookup} layer over whatever `HttpClient` is in context,
 * identified by `options.contact`. The production graph supplies
 * `FetchHttpClient` (see {@link biblioLookupLayer}); a test supplies a
 * stubbed fetch under the same `FetchHttpClient` slot. Kept separate from
 * {@link biblioLookupLayer} so tests can inject their own client without
 * bundling the global fetch. Each call builds a new layer, so build it once
 * and share the value (layers memoize by reference).
 *
 * @since 0.1.0
 */
export const biblioLookupClientLayer = (
  options: BiblioLookupOptions,
): Layer.Layer<BiblioLookup, never, HttpClient.HttpClient> =>
  Layer.effect(BiblioLookup)(makeBiblioLookup(options));

/**
 * Production {@link BiblioLookup} layer over `FetchHttpClient` (the global
 * `fetch`), identified by `options.contact`. Use
 * {@link biblioLookupClientLayer} to supply your own `HttpClient`, e.g. a
 * stub in tests. Each call builds a new layer, so build it once and share
 * the value (layers memoize by reference).
 *
 * @since 0.1.0
 */
export const biblioLookupLayer = (options: BiblioLookupOptions): Layer.Layer<BiblioLookup> =>
  biblioLookupClientLayer(options).pipe(Layer.provide(FetchHttpClient.layer));
