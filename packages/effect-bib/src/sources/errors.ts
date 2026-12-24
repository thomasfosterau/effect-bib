/**
 * The typed error channel shared by every {@link BiblioLookup} source client.
 *
 * @copyright Thomas Foster
 * @module effect-bib/sources/errors
 * @since 0.1.0
 */

// A leaf module, so the per-source clients and the service can all import it
// without a cycle.

import * as Schema from "effect/Schema";

/**
 * The external source authorities a lookup can fail against: `doi` is
 * content negotiation at `doi.org`, `web` a page fetched by `byUrl`,
 * `pubmed` NCBI's E-utilities and PMC ID Converter.
 *
 * @since 0.1.0
 */
export const LookupSource = Schema.Literals([
  "openlibrary",
  "crossref",
  "openalex",
  "doi",
  "web",
  "pubmed",
]);
/**
 * @since 0.1.0
 */
export type LookupSource = typeof LookupSource.Type;

/**
 * A bad identifier the caller supplied — fix the input, don't retry. The
 * kind is `unknown` when `byIdentifier` was given something it does not know.
 *
 * @since 0.1.0
 */
export class InvalidIdentifier extends Schema.TaggedError<
  InvalidIdentifier,
  { readonly brand: unique symbol }
>()("InvalidIdentifier", {
  kind: Schema.Literals(["isbn", "doi", "arxiv", "pmid", "unknown"]),
  value: Schema.String,
}) {}

/**
 * The connection failed, or broke while the response was read. Often
 * transient.
 *
 * @since 0.5.0
 */
export class TransportReason extends Schema.TaggedError<
  TransportReason,
  { readonly brand: unique symbol }
>()("Transport", {}) {}

/**
 * The upstream answered with a status that is neither a success nor a 404.
 * `retryAfter` is how long its `Retry-After` header asked callers to wait.
 *
 * @since 0.5.0
 */
export class StatusReason extends Schema.TaggedError<
  StatusReason,
  { readonly brand: unique symbol }
>()("Status", {
  status: Schema.Int,
  retryAfter: Schema.Option(Schema.Duration),
}) {}

/**
 * The upstream answered with a body that is not what was asked for: the wrong
 * media type, not JSON, or JSON of another shape.
 *
 * @since 0.5.0
 */
export class UnexpectedBodyReason extends Schema.TaggedError<
  UnexpectedBodyReason,
  { readonly brand: unique symbol }
>()("UnexpectedBody", {}) {}

/**
 * The exchange, redirects and body included, ran past its time limit. Often
 * transient.
 *
 * @since 0.5.0
 */
export class TimeoutReason extends Schema.TaggedError<
  TimeoutReason,
  { readonly brand: unique symbol }
>()("Timeout", {}) {}

/**
 * The body ran past the size limit, `maxBytes`.
 *
 * @since 0.5.0
 */
export class TooLargeReason extends Schema.TaggedError<
  TooLargeReason,
  { readonly brand: unique symbol }
>()("TooLarge", { maxBytes: Schema.Int }) {}

/**
 * The upstream redirected somewhere the request policy will not follow, too
 * many times, or without a usable location.
 *
 * @since 0.5.0
 */
export class RedirectReason extends Schema.TaggedError<
  RedirectReason,
  { readonly brand: unique symbol }
>()("Redirect", {}) {}

/**
 * Why a lookup failed upstream, for `Effect.catchReason("LookupFailed", …)`.
 *
 * @since 0.5.0
 */
export const LookupFailureReason = Schema.Union([
  TransportReason,
  StatusReason,
  UnexpectedBodyReason,
  TimeoutReason,
  TooLargeReason,
  RedirectReason,
]);
/**
 * @since 0.5.0
 */
export type LookupFailureReason = typeof LookupFailureReason.Type;

/**
 * An upstream failure: `reason` says which kind, to branch on;
 * `description` is a sentence that is safe to log.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import * as Effect from "effect/Effect"
 * import * as Option from "effect/Option"
 * import { LookupFailed, StatusReason } from "@thomasfosterau/effect-bib/sources"
 *
 * const lookup: Effect.Effect<string, LookupFailed> = Effect.fail(
 *   new LookupFailed({
 *     source: "crossref",
 *     reason: new StatusReason({ status: 429, retryAfter: Option.none() }),
 *     description: "upstream returned HTTP 429",
 *   }),
 * )
 * const handled = lookup.pipe(
 *   Effect.catchReason("LookupFailed", "Status", ({ status }) => Effect.succeed(`HTTP ${status}`)),
 * )
 * assert.strictEqual(await Effect.runPromise(handled), "HTTP 429")
 * ```
 *
 * @since 0.1.0
 */
export class LookupFailed extends Schema.TaggedError<
  LookupFailed,
  { readonly brand: unique symbol }
>()("LookupFailed", {
  source: LookupSource,
  reason: LookupFailureReason,
  description: Schema.String,
}) {}

/**
 * A URL the caller supplied that the request policy will not fetch — a
 * non-http(s) scheme, embedded credentials, a non-default port, or a
 * private, loopback, link-local, unique-local or local-network host — with
 * the reason. Fix the input, don't retry. The `url` omits credentials, query
 * and fragment so refusing a request does not disclose them in an error log.
 *
 * @since 0.1.0
 */
export class RefusedUrl extends Schema.TaggedError<RefusedUrl, { readonly brand: unique symbol }>()(
  "RefusedUrl",
  {
    url: Schema.String,
    reason: Schema.String,
  },
) {}

/**
 * The typed error channel for a lookup.
 *
 * @since 0.1.0
 */
export type LookupError = InvalidIdentifier | LookupFailed | RefusedUrl;
