/**
 * The request policy every lookup that follows a server-chosen URL applies:
 * `byUrl` (a caller-supplied page) and DOI content negotiation (a resolver
 * redirect). It is the server-side request forgery (SSRF) boundary, so it
 * lives in the library rather than in the caller's `HttpClient`.
 *
 * A URL is fetched only when it is `http` or `https`, carries no
 * credentials, uses its scheme's default port, and names a host that is not
 * a private, loopback, link-local, unique-local, reserved or metadata
 * address (an IP literal in such a range, `localhost`, a single-label name,
 * or a `.local` / `.internal` / `.home.arpa` name). When the caller supplies
 * a resolver, every address a host resolves to is held to the same ranges;
 * without one (a Worker cannot resolve DNS) only the URL itself is checked.
 * Redirects are never followed by `fetch`: each one is re-checked against
 * the policy and followed by hand, at most {@link MAX_REDIRECTS} deep. The
 * whole exchange is bounded by {@link withFetchTimeout} and the body read by
 * {@link readBoundedText} is capped.
 *
 * @copyright Thomas Foster
 * @module effect-bib/sources/fetch-policy
 * @since 0.1.0
 */

import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import {
  FetchHttpClient,
  Headers,
  HttpBody,
  HttpClientRequest,
  UrlParams,
  type HttpClient,
  type HttpClientError,
  type HttpClientResponse,
} from "effect/http";
import { LookupFailed, type LookupSource } from "./errors.ts";

/**
 * The most redirects followed from the first URL.
 *
 * @since 0.1.0
 */
const MAX_REDIRECTS = 5;

const REDIRECT_STATUSES: readonly number[] = [301, 302, 303, 307, 308];
const SENSITIVE_HEADERS: readonly string[] = ["authorization", "proxy-authorization", "cookie"];

/**
 * The time allowed for one guarded exchange, every redirect and the body
 * read included.
 *
 * @since 0.1.0
 */
const FETCH_TIMEOUT = "10 seconds";

/**
 * Resolves a host name to the addresses it would connect to (IPv4 dotted
 * quads or IPv6 text, without brackets). Supplied by a caller whose runtime
 * can resolve DNS (Node's `dns.promises.lookup`, say); an empty answer
 * refuses the host. It cannot fail: a resolver whose lookup can fail answers
 * that failure with no addresses (`Effect.orElseSucceed(() => [])`), which
 * refuses the host. It is a best-effort pre-check: the connection resolves
 * the name again, so it does not stop DNS rebinding. Pinning the connection
 * is the caller's transport's job (a dispatcher that checks the address at
 * connect time).
 *
 * @since 0.1.0
 */
export type ResolveAddresses = (hostname: string) => Effect.Effect<readonly string[]>;

/**
 * How {@link fetchGuarded} treats one exchange: the source its failures are
 * reported against, an optional extra test each hop must pass (DOI
 * negotiation's agency allow-list), and an optional resolver.
 *
 * @since 0.1.0
 */
export interface FetchPolicy {
  readonly source: LookupSource;
  readonly allowHop: Option.Option<(url: URL) => boolean>;
  readonly resolveAddresses: Option.Option<ResolveAddresses>;
}

// ── Addresses ────────────────────────────────────────────────────────

/** An IPv4 range: its network address as a 32-bit number and its prefix length. */
type Range4 = readonly [network: number, prefix: number];

/** Packs four octets into an unsigned 32-bit number. */
const pack4 = (a: number, b: number, c: number, d: number): number =>
  ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;

/** The IPv4 ranges never fetched: this-network, private, shared, loopback, link-local (cloud metadata), protocol, documentation, benchmarking, multicast and reserved. */
const REFUSED_V4: readonly Range4[] = [
  [pack4(0, 0, 0, 0), 8],
  [pack4(10, 0, 0, 0), 8],
  [pack4(100, 64, 0, 0), 10],
  [pack4(127, 0, 0, 0), 8],
  [pack4(169, 254, 0, 0), 16],
  [pack4(172, 16, 0, 0), 12],
  [pack4(192, 0, 0, 0), 24],
  [pack4(192, 0, 2, 0), 24],
  [pack4(192, 88, 99, 0), 24],
  [pack4(192, 168, 0, 0), 16],
  [pack4(198, 18, 0, 0), 15],
  [pack4(198, 51, 100, 0), 24],
  [pack4(203, 0, 113, 0), 24],
  [pack4(224, 0, 0, 0), 4],
  [pack4(240, 0, 0, 0), 4],
];

/** True when `address` falls in `range`. */
const inRange4 = (address: number, [network, prefix]: Range4): boolean =>
  prefix === 0 || address >>> (32 - prefix) === network >>> (32 - prefix);

/** True for an IPv4 address in a refused range. */
const refused4 = (address: number): boolean =>
  Arr.some(REFUSED_V4, (range) => inRange4(address, range));

/** A dotted-quad IPv4 address as a 32-bit number. */
function parse4(text: string): Option.Option<number> {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(text)) return Option.none();
  const octets = text.split(".").map(Number);
  return Arr.every(octets, (octet) => octet <= 255)
    ? Option.some(pack4(octets[0] ?? 0, octets[1] ?? 0, octets[2] ?? 0, octets[3] ?? 0))
    : Option.none();
}

/** One side of an IPv6 address around `::`, as 16-bit groups. */
function groups6(side: string): Option.Option<readonly number[]> {
  if (side === "") return Option.some([]);
  const parts = side.split(":");
  return Arr.every(parts, (part) => /^[0-9a-f]{1,4}$/i.test(part))
    ? Option.some(parts.map((part) => Number.parseInt(part, 16)))
    : Option.none();
}

/** An IPv6 address (no brackets, no zone) as its eight 16-bit groups. */
function parse6(text: string): Option.Option<readonly number[]> {
  const dotted = /^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(text);
  if (dotted !== null) {
    // An IPv4 tail (`::ffff:8.8.8.8`) stands for the last two groups.
    return Option.flatMap(parse4(dotted[2] ?? ""), (v4) => {
      const head = dotted[1] ?? "";
      const tail = `${(v4 >>> 16).toString(16)}:${(v4 & 0xffff).toString(16)}`;
      return parse6(`${head}${tail}`);
    });
  }
  const halves = text.split("::");
  if (halves.length > 2) return Option.none();
  return Option.flatMap(groups6(halves[0] ?? ""), (head) =>
    Option.flatMap(groups6(halves[1] ?? ""), (tail) => {
      if (halves.length === 1) return head.length === 8 ? Option.some(head) : Option.none();
      const missing = 8 - head.length - tail.length;
      return missing >= 1
        ? Option.some([...head, ...Arr.replicate(0, missing), ...tail])
        : Option.none();
    }),
  );
}

/** The IPv4 address held in two 16-bit groups. */
const embedded4 = (high: number, low: number): number => ((high << 16) | low) >>> 0;

/** Reads the 16-bit group at an index of an IPv6 address. */
type Group = (index: number) => number;

/** The first `count` groups are all zero. */
const zeros = (at: Group, count: number): boolean =>
  Arr.every(Arr.range(0, count - 1), (index) => at(index) === 0);

/** The IPv4 address held in two groups is refused. */
const refusedEmbedded = (at: Group, high: number): boolean =>
  refused4(embedded4(at(high), at(high + 1)));

/** One test per refused IPv6 range; an address is refused when any holds. */
const REFUSED_V6: readonly ((at: Group) => boolean)[] = [
  // Unspecified, loopback, IPv4-compatible.
  (at) => zeros(at, 6),
  // IPv4-mapped.
  (at) => zeros(at, 5) && at(5) === 0xffff && refusedEmbedded(at, 6),
  // Unique-local, link-local, site-local, multicast.
  (at) => (at(0) & 0xfe00) === 0xfc00,
  (at) => (at(0) & 0xffc0) === 0xfe80 || (at(0) & 0xffc0) === 0xfec0,
  (at) => (at(0) & 0xff00) === 0xff00,
  // Documentation, Teredo, discard.
  (at) => at(0) === 0x2001 && (at(1) === 0x0db8 || at(1) === 0),
  (at) => at(0) === 0x3fff && (at(1) & 0xf000) === 0,
  // Benchmarking (2001:2::/48).
  (at) => at(0) === 0x2001 && at(1) === 0x0002 && at(2) === 0,
  (at) => at(0) === 0x0100 && zeros((index) => at(index + 1), 3),
  // NAT64 (local-use always; well-known when it embeds a refused address), 6to4.
  (at) => at(0) === 0x0064 && at(1) === 0xff9b && (at(2) !== 0 || refusedEmbedded(at, 6)),
  (at) => at(0) === 0x2002 && refusedEmbedded(at, 1),
];

/**
 * True for an IPv6 address that is unspecified, loopback or IPv4-compatible,
 * unique-local, link-local, site-local, multicast, documentation, discard
 * or Teredo, or that embeds a refused IPv4 address (IPv4-mapped, NAT64,
 * 6to4).
 */
function refused6(groups: readonly number[]): boolean {
  return Arr.some(REFUSED_V6, (rule) => rule((index) => groups[index] ?? 0));
}

/**
 * Why an IP address (IPv4 dotted quad or IPv6 text without brackets) may
 * not be fetched, or `None` when it is a public address. Text that is
 * neither is refused.
 *
 * @since 0.1.0
 */
export function addressRefusal(address: string): Option.Option<string> {
  const v4 = parse4(address);
  if (Option.isSome(v4))
    return refused4(v4.value) ? Option.some(`a non-public address (${address})`) : Option.none();
  return Option.match(parse6(address.toLowerCase()), {
    onNone: () => Option.some(`an unrecognised address (${address})`),
    onSome: (groups) =>
      refused6(groups) ? Option.some(`a non-public address (${address})`) : Option.none(),
  });
}

/** Host-name suffixes that only ever name a local network or the host itself. */
const LOCAL_SUFFIXES = ["localhost", "local", "internal", "home.arpa", "localdomain", "lan"];

/** Why a host (as `URL.hostname` spells it) may not be fetched, or `None`. */
function hostRefusal(hostname: string): Option.Option<string> {
  const host = Str.toLowerCase(hostname.replace(/\.+$/, ""));
  if (host.startsWith("[") && host.endsWith("]")) return addressRefusal(host.slice(1, -1));
  if (Option.isSome(parse4(host))) return addressRefusal(host);
  if (!host.includes(".")) return Option.some(`a single-label host (${host})`);
  return Arr.some(LOCAL_SUFFIXES, (suffix) => host === suffix || host.endsWith(`.${suffix}`))
    ? Option.some(`a local host name (${host})`)
    : Option.none();
}

/** True when the host is an IP literal, which needs no resolution. */
const isIpLiteral = (hostname: string): boolean =>
  hostname.startsWith("[") || Option.isSome(parse4(hostname));

/**
 * Why a URL may not be fetched under the policy (scheme, credentials, port,
 * host), or `None` when it may.
 *
 * @since 0.1.0
 */
function urlRefusal(url: URL): Option.Option<string> {
  if (url.protocol !== "https:" && url.protocol !== "http:")
    return Option.some(`the ${url.protocol} scheme`);
  if (url.username !== "" || url.password !== "") return Option.some("embedded credentials");
  if (url.port !== "") return Option.some(`a non-default port (${url.port})`);
  return hostRefusal(url.hostname);
}

/**
 * Parses `location` against `base` and applies {@link urlRefusal}: the URL
 * to fetch, or why it may not be.
 *
 * @since 0.1.0
 */
export function checkUrl(location: string, base?: string): Result.Result<URL, string> {
  return Result.try({
    try: () => new URL(location, base),
    catch: () => "an unparseable URL",
  }).pipe(
    Result.flatMap((url) =>
      Option.match(urlRefusal(url), {
        onNone: () => Result.succeed(url),
        onSome: (reason) => Result.fail(reason),
      }),
    ),
  );
}

// ── Guarded exchange ─────────────────────────────────────────────────

/**
 * The full policy check of one hop: {@link urlRefusal}, the policy's
 * `allowHop` and, when there is a resolver, every resolved address. `None`
 * when the hop may be fetched, else why not.
 *
 * @since 0.1.0
 */
export function hopRefusal(url: URL, policy: FetchPolicy): Effect.Effect<Option.Option<string>> {
  const syntactic = urlRefusal(url);
  if (Option.isSome(syntactic)) return Effect.succeed(syntactic);
  if (Option.isSome(policy.allowHop) && !policy.allowHop.value(url))
    return Effect.succeedSome(`a host outside the allow-list (${url.hostname})`);
  const resolve = policy.resolveAddresses;
  if (Option.isNone(resolve) || isIpLiteral(url.hostname)) return Effect.succeedNone;
  return resolve
    .value(url.hostname)
    .pipe(
      Effect.map((addresses) =>
        Arr.isReadonlyArrayNonEmpty(addresses)
          ? Arr.findFirst(addresses, (address) => Option.isSome(addressRefusal(address))).pipe(
              Option.map((address) => `${url.hostname}, which resolves to ${address}`),
            )
          : Option.some(`${url.hostname}, which resolves to no address`),
      ),
    );
}

type RequestEffect = Effect.Effect<
  HttpClientRequest.HttpClientRequest,
  HttpClientError.HttpClientError
>;

const withoutFetchCredentials = (init: globalThis.RequestInit): globalThis.RequestInit => {
  const headers = Arr.filter(
    Arr.fromIterable(new globalThis.Headers(init.headers).entries()),
    ([name]) => !Arr.contains(SENSITIVE_HEADERS, name),
  );
  return { ...init, headers: new globalThis.Headers(headers), credentials: "omit" };
};

/** Sends one hop with redirects left to the caller, so each is checked before it is followed. */
function send(
  client: HttpClient.HttpClient,
  request: RequestEffect,
  source: LookupSource,
  stripCredentials = false,
): Effect.Effect<HttpClientResponse.HttpClientResponse, LookupFailed> {
  const response = client.postprocess(request).pipe(
    // A client under `filterStatusOk` turns a 3xx or 404 into an error; read the response either way.
    Effect.catchTag("HttpClientError", (error) =>
      error.reason._tag === "StatusCodeError"
        ? Effect.succeed(error.reason.response)
        : Effect.fail(
            new LookupFailed({ source, description: `request failed: ${error.reason._tag}` }),
          ),
    ),
  );
  return Effect.flatMap(Effect.serviceOption(FetchHttpClient.RequestInit), (init) => {
    const requestInit: globalThis.RequestInit = {
      ...Option.getOrElse(init, () => ({})),
      redirect: "manual",
    };
    return Effect.provideService(
      response,
      FetchHttpClient.RequestInit,
      stripCredentials ? withoutFetchCredentials(requestInit) : requestInit,
    );
  });
}

/**
 * The final (non-redirect) response of a guarded exchange, and the URL that
 * gave it.
 *
 * @since 0.1.0
 */
export interface GuardedResponse {
  readonly url: URL;
  readonly response: HttpClientResponse.HttpClientResponse;
}

const removeSensitiveHeaders = (
  request: HttpClientRequest.HttpClientRequest,
): HttpClientRequest.HttpClientRequest =>
  Arr.reduce(SENSITIVE_HEADERS, request, (result, name) =>
    HttpClientRequest.removeHeader(result, name),
  );

const discard = (response: HttpClientResponse.HttpClientResponse): Effect.Effect<void> =>
  Effect.ignore(Effect.asVoid(Stream.runHead(response.stream)));

const redirectRequest = (
  request: HttpClientRequest.HttpClientRequest,
  from: URL,
  to: URL,
  status: number,
): HttpClientRequest.HttpClientRequest => {
  let next = request;
  if (
    ((status === 301 || status === 302) && request.method === "POST") ||
    (status === 303 && request.method !== "GET" && request.method !== "HEAD")
  ) {
    next = HttpClientRequest.setMethod(next, "GET");
    next = HttpClientRequest.setBody(next, HttpBody.empty);
    next = HttpClientRequest.removeHeader(next, "content-encoding");
    next = HttpClientRequest.removeHeader(next, "content-language");
    next = HttpClientRequest.removeHeader(next, "content-location");
  }
  if (from.origin !== to.origin) next = removeSensitiveHeaders(next);
  const requestUrl = new URL(to.href);
  const hash: Option.Option<string> =
    requestUrl.hash === "" ? Option.none() : Option.some(requestUrl.hash.slice(1));
  requestUrl.hash = "";
  return HttpClientRequest.makeWith(
    next.method,
    requestUrl.href,
    UrlParams.empty,
    hash,
    next.headers,
    next.body,
  );
};

/** Follows the exchange from `url`, checking each hop before it is sent. */
function follow(
  client: HttpClient.HttpClient,
  url: URL,
  policy: FetchPolicy,
  hops: number,
  request: RequestEffect,
  stripCredentials: boolean,
): Effect.Effect<GuardedResponse, LookupFailed> {
  const failed = (description: string) => new LookupFailed({ source: policy.source, description });
  const checked = hops === 0 ? Effect.succeed(Option.none<string>()) : hopRefusal(url, policy);
  return Effect.flatMap(checked, (refusal) => {
    if (Option.isSome(refusal))
      return Effect.fail(failed(`refused a redirect to ${refusal.value}`));
    return Effect.flatMap(send(client, request, policy.source, stripCredentials), (response) => {
      if (!Arr.contains(REDIRECT_STATUSES, response.status))
        return Effect.succeed({ url, response });
      return Effect.flatMap(discard(response), () => {
        if (hops >= MAX_REDIRECTS) return Effect.fail(failed("too many redirects"));
        return Option.match(Headers.get(response.headers, "location"), {
          onNone: () => Effect.fail(failed(`redirect ${response.status} without a location`)),
          onSome: (location) =>
            Result.match(
              Result.try({ try: () => new URL(location, url), catch: () => "unparseable" }),
              {
                onFailure: () => Effect.fail(failed("redirect to an unparseable location")),
                onSuccess: (next) => {
                  if (url.protocol === "https:" && next.protocol === "http:")
                    return Effect.fail(failed("refused a redirect to an insecure scheme"));
                  const nextRequest = redirectRequest(response.request, url, next, response.status);
                  return follow(
                    client,
                    next,
                    policy,
                    hops + 1,
                    Effect.succeed(nextRequest),
                    stripCredentials || url.origin !== next.origin,
                  );
                },
              },
            ),
        });
      });
    });
  });
}

/**
 * Bounds an exchange (its hops and its body read) by {@link FETCH_TIMEOUT},
 * failing with a {@link LookupFailed} when the time runs out.
 *
 * @since 0.1.0
 */
export const withFetchTimeout = <A, E, R>(
  exchange: Effect.Effect<A, E, R>,
  source: LookupSource,
): Effect.Effect<A, E | LookupFailed, R> =>
  exchange.pipe(
    Effect.timeoutOrElse({
      duration: FETCH_TIMEOUT,
      orElse: () => Effect.fail(new LookupFailed({ source, description: "timed out" })),
    }),
  );

/**
 * Fetches `url` under the policy and hands the first non-redirect response,
 * whatever its status, to `read`. The caller has already checked `url`
 * itself (with {@link hopRefusal}, or because it is a fixed endpoint); every
 * redirect is checked with {@link hopRefusal} before it is sent and followed
 * by hand, at most {@link MAX_REDIRECTS}. Only 301, 302, 303, 307 and 308
 * are redirects; credentials are stripped across origins and HTTPS cannot
 * downgrade to HTTP. A refused redirect or a transport fault is a
 * {@link LookupFailed}. Wrap the whole exchange, `read` included, in
 * {@link withFetchTimeout}.
 *
 * @since 0.1.0
 */
export const fetchGuarded = <A, E>(
  client: HttpClient.HttpClient,
  url: URL,
  policy: FetchPolicy,
  read: (answer: GuardedResponse) => Effect.Effect<A, E>,
): Effect.Effect<A, E | LookupFailed> =>
  Effect.flatMap(
    follow(client, url, policy, 0, client.preprocess(HttpClientRequest.get(url.href)), false),
    read,
  );

/** A body over the cap, raised while it streams in. */
const tooLarge = (source: LookupSource, maxBytes: number): LookupFailed =>
  new LookupFailed({ source, description: `response larger than ${maxBytes} bytes` });

/**
 * Reads a response body as UTF-8 text, failing with {@link LookupFailed} as
 * soon as it exceeds `maxBytes` (a declared `Content-Length` over the cap
 * fails before any of it is read), so an endless or oversized body is never
 * buffered whole.
 *
 * @since 0.1.0
 */
export function readBoundedText(
  response: HttpClientResponse.HttpClientResponse,
  maxBytes: number,
  source: LookupSource,
): Effect.Effect<string, LookupFailed> {
  const declared = Option.flatMap(Headers.get(response.headers, "content-length"), (length) =>
    /^\d+$/.test(length) ? Option.some(Number(length)) : Option.none(),
  );
  if (Option.isSome(declared) && declared.value > maxBytes)
    return Effect.fail(tooLarge(source, maxBytes));
  return response.stream.pipe(
    Stream.mapError(() => new LookupFailed({ source, description: "failed to read the response" })),
    Stream.mapAccumEffect(
      () => 0,
      (seen: number, chunk: Uint8Array) =>
        seen + chunk.byteLength > maxBytes
          ? Effect.fail(tooLarge(source, maxBytes))
          : Effect.succeed([seen + chunk.byteLength, [chunk]] as const),
    ),
    Stream.runCollect,
    Effect.map((chunks) => {
      const bytes = new Uint8Array(Arr.reduce(chunks, 0, (sum, chunk) => sum + chunk.byteLength));
      Arr.reduce(chunks, 0, (offset, chunk) => {
        bytes.set(chunk, offset);
        return offset + chunk.byteLength;
      });
      return new TextDecoder().decode(bytes);
    }),
  );
}

/**
 * A response's media type (`text/html` from `text/html; charset=utf-8`),
 * lower-cased, or `""` when it declares none.
 *
 * @since 0.1.0
 */
export const mediaType = (response: HttpClientResponse.HttpClientResponse): string =>
  Option.match(Headers.get(response.headers, "content-type"), {
    onNone: () => "",
    onSome: (value) => Str.toLowerCase((value.split(";")[0] ?? "").trim()),
  });
