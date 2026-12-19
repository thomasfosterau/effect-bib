/**
 * A publisher's page, fetched and read for the citation metadata it embeds
 * (Highwire Press tags, schema.org JSON-LD, Dublin Core, COinS) with
 * {@link readEmbeddedMetadata}. The URL comes from the caller, so the fetch
 * runs under the library's request policy (`fetch-policy.ts`): no private or
 * local-network host, no credentials or odd ports, every redirect re-checked
 * and followed by hand, a time and size limit, and an HTML content type.
 *
 * @copyright Thomas Foster
 * @module effect-bib/sources/web
 * @since 0.1.0
 */

import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import { HttpClient, HttpClientRequest } from "effect/http";
import { type EmbeddedMetadata, readEmbeddedMetadata } from "../embedded.ts";
import { MAX_INPUT_LENGTH } from "../parse.ts";
import { LookupFailed, RefusedUrl } from "./errors.ts";
import {
  checkUrl,
  fetchGuarded,
  type FetchPolicy,
  type GuardedResponse,
  hopRefusal,
  mediaType,
  readBoundedText,
  type ResolveAddresses,
  withFetchTimeout,
} from "./fetch-policy.ts";

/** The media types read as a page. */
const HTML_TYPES = ["text/html", "application/xhtml+xml"];

/** What a page fetch asks for. */
const ACCEPT_HTML = "text/html, application/xhtml+xml;q=0.9";

/**
 * How {@link lookupWebPage} fetches: an optional resolver that holds every
 * address a host resolves to to the request policy (see
 * {@link ResolveAddresses}).
 *
 * @since 0.1.0
 */
export interface WebPageOptions {
  readonly resolveAddresses?: ResolveAddresses;
}

/** A `LookupFailed` from a page fetch. */
const failed = (description: string): LookupFailed =>
  new LookupFailed({ source: "web", description });

const redactedUrl = (value: string): string =>
  Result.match(Result.try({ try: () => new URL(value), catch: () => "unparseable" }), {
    onFailure: () => "<unparseable URL>",
    onSuccess: (url) => {
      if (url.username === "" && url.password === "" && url.search === "" && url.hash === "")
        return value;
      url.username = "";
      url.password = "";
      url.search = "";
      url.hash = "";
      return url.href;
    },
  });

const refused = (url: string, reason: string): RefusedUrl =>
  new RefusedUrl({ url: redactedUrl(url), reason });

/** Reads the final response: `None` on a 404, the page's embedded metadata from an HTML 2xx. */
function readPage({
  url,
  response,
}: GuardedResponse): Effect.Effect<Option.Option<EmbeddedMetadata>, LookupFailed> {
  if (response.status === 404) return Effect.succeedNone;
  if (response.status < 200 || response.status >= 300)
    return Effect.fail(failed(`upstream returned HTTP ${response.status}`));
  const type = mediaType(response);
  if (!Arr.contains(HTML_TYPES, type))
    return Effect.fail(
      failed(`not an HTML page (${type === "" ? "no content type" : "unsupported content type"})`),
    );
  return readBoundedText(response, MAX_INPUT_LENGTH, "web").pipe(
    Effect.map((html) => {
      const found = readEmbeddedMetadata(html, { url: url.href });
      // The page record names the URL that answered, whatever URL the page claims.
      return Option.some({
        ...found,
        page: Option.map(found.page, (record) => ({ ...record, URL: url.href })),
      });
    }),
  );
}

/**
 * Fetches the page at `url` and reads its embedded citation metadata, the
 * page record's URL being the one that finally answered. `Option.none()` on
 * a clean 404. A URL the request policy refuses — not `http` / `https`,
 * with credentials or a non-default port, or naming a private, loopback,
 * link-local, unique-local, reserved or local-network host (or, with
 * `options.resolveAddresses`, a host resolving to one) — fails with
 * {@link RefusedUrl} before any request; its `url` omits credentials, query
 * and fragment, and is `<unparseable URL>` when the input cannot be parsed.
 * A redirect is re-checked against the same policy and followed by hand, at
 * most five deep; a refused one,
 * any other status, a response that is not `text/html` /
 * `application/xhtml+xml`, a body over `MAX_INPUT_LENGTH` bytes or an
 * exchange over ten seconds fails with {@link LookupFailed}. The body is
 * read as UTF-8. `client` is expected to carry the User-Agent; the request
 * asks for HTML whatever `Accept` the client sets.
 *
 * **Host names are checked as written unless you pass a resolver.** Without
 * `options.resolveAddresses` (a Worker cannot resolve DNS), a public-looking
 * name that resolves to a private or loopback address is fetched: the
 * policy is fail-open for host names. With a resolver, every address is
 * checked, but the connection is not pinned to the checked address, so DNS
 * rebinding between the check and the connect is still possible: the
 * resolver is a best-effort pre-check. To close that gap on Node, give the
 * lookup layer an `HttpClient` whose transport checks the address it
 * actually connects to (an undici `Agent` whose `connect.lookup` refuses
 * non-public addresses; see `docs/lookup.md` in the repository).
 *
 * @since 0.1.0
 */
export const lookupWebPage: (
  client: HttpClient.HttpClient,
  url: string,
  options?: WebPageOptions,
) => Effect.Effect<Option.Option<EmbeddedMetadata>, LookupFailed | RefusedUrl> = Effect.fn(
  "lookupWebPage",
)(function* (client: HttpClient.HttpClient, url: string, options: WebPageOptions = {}) {
  const start = checkUrl(url);
  if (Result.isFailure(start)) return yield* refused(url, start.failure);
  const policy: FetchPolicy = {
    source: "web",
    allowHop: Option.none(),
    resolveAddresses: Option.fromUndefinedOr(options.resolveAddresses),
  };
  const page = client.pipe(
    HttpClient.mapRequest(HttpClientRequest.setHeader("accept", ACCEPT_HTML)),
  );
  return yield* withFetchTimeout(
    Effect.flatMap(
      hopRefusal(start.success, policy),
      (refusal): Effect.Effect<Option.Option<EmbeddedMetadata>, LookupFailed | RefusedUrl> =>
        Option.isSome(refusal)
          ? Effect.fail(refused(url, refusal.value))
          : fetchGuarded(page, start.success, policy, readPage),
    ),
    "web",
  );
});
