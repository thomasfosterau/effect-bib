/**
 * `byUrl` and the request policy (`src/sources/fetch-policy.ts`): every
 * refusal, on the first URL and on a redirect hop, and the bounds. The
 * network is stubbed at `FetchHttpClient.Fetch`.
 */

import { it } from "@effect/vitest";
import { assert, describe, expect } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { FetchHttpClient, HttpBody, HttpClient, HttpClientRequest } from "effect/http";
import {
  BiblioLookup,
  biblioLookupClientLayer,
  type BiblioLookupOptions,
  LookupFailed,
  lookupWebPage,
  RefusedUrl,
} from "@thomasfosterau/effect-bib/Sources";
import { addressRefusal, type ResolveAddresses } from "../../src/sources/fetch-policy.ts";
import { MAX_INPUT_LENGTH } from "../../src/Parse.ts";
import { stubRouter, type StubRoute, withLayer } from "./stub-http.ts";
import { expectSome } from "../assert.ts";

const CONTACT = { product: "biblio-tests/0.0", email: "biblio+tests@example.org" } as const;

const PAGE = `<html><head>
  <meta name="citation_title" content="Structure of Scientific Revolutions">
  <meta name="citation_author" content="Kuhn, Thomas S.">
</head><body></body></html>`;

/** A 200 HTML page route. */
const html = (raw = PAGE, contentType = "text/html; charset=utf-8"): StubRoute => ({
  status: 200,
  body: {},
  raw,
  contentType,
});

/** A redirect route. */
const redirect = (location: string, status = 302): StubRoute => ({ status, body: {}, location });

/** `byUrl` over a stub layer, un-run. */
const byUrl = (
  layer: Layer.Layer<HttpClient.HttpClient>,
  url: string,
  options: Partial<BiblioLookupOptions> = {},
) =>
  Effect.gen(function* () {
    const lookup = yield* BiblioLookup;
    return yield* lookup.byUrl(url);
  }).pipe(
    withLayer(biblioLookupClientLayer({ contact: CONTACT, ...options }).pipe(Layer.provide(layer))),
  );

const START = "https://example.org/paper";

/** A lookup that fails with `NXDOMAIN` for a host it has no answer for. */
const lookup =
  (answers: Readonly<Record<string, readonly string[]>>) =>
  (hostname: string): Effect.Effect<readonly string[], string> =>
    hostname in answers ? Effect.succeed(answers[hostname] ?? []) : Effect.fail("NXDOMAIN");

/** The documented shape: a lookup that can fail answers its failure with no addresses. */
const resolving =
  (answers: Readonly<Record<string, readonly string[]>>): ResolveAddresses =>
  (hostname) =>
    lookup(answers)(hostname).pipe(Effect.orElseSucceed((): readonly string[] => []));

/** A layer whose fetch answers `respond`, honouring the abort signal. */
const hanging = (respond: () => Promise<Response>): Layer.Layer<HttpClient.HttpClient> =>
  FetchHttpClient.layer.pipe(
    Layer.provide(
      Layer.succeed(FetchHttpClient.Fetch, (_input, init) =>
        Promise.race([
          respond(),
          new Promise<Response>((_, reject) =>
            init?.signal?.addEventListener("abort", () => reject(init.signal?.reason)),
          ),
        ]),
      ),
    ),
  );

/** The failure of `byUrl` over `layer` once the lookup time limit elapses (test clock). */
const timesOut = (layer: Layer.Layer<HttpClient.HttpClient>) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(Effect.flip(byUrl(layer, START)));
    yield* TestClock.adjust("11 seconds");
    return yield* Fiber.join(fiber);
  });

/** A fetch response that never completes. */
const endless = (): Promise<Response> =>
  Promise.resolve(
    new Response(
      new ReadableStream<Uint8Array>({
        start: (controller) => controller.enqueue(new TextEncoder().encode("<html>")),
      }),
      { status: 200, headers: { "content-type": "text/html" } },
    ),
  );

describe("BiblioLookup.byUrl", () => {
  it.effect(
    "reads the page's embedded metadata, identifying itself without the contact email",
    () =>
      Effect.gen(function* () {
        const { layer, urls, userAgents, accepts, redirects } = stubRouter({ [START]: html() });
        const found = expectSome(yield* byUrl(layer, START), "page metadata");
        const record = expectSome(found.page, "a page record");
        expect(record.title).toBe("Structure of Scientific Revolutions");
        expect(record.URL).toBe(START);
        expect(urls).toEqual([START]);
        expect(userAgents).toEqual([CONTACT.product]);
        expect(accepts[0]).toContain("text/html");
        expect(redirects).toEqual(["manual"]);
      }),
  );

  it.effect(
    "names the URL that answered, not the URL the page claims, and leaves COinS alone",
    () =>
      Effect.gen(function* () {
        const next = "https://www.example.com/articles/1";
        const claims = `<html><head>
  <meta name="citation_title" content="Structure of Scientific Revolutions">
  <meta name="citation_abstract_html_url" content="https://mirror.example.net/kuhn">
</head><body>
  <span class="Z3988" title="ctx_ver=Z39.88-2004&amp;rft.btitle=Sapiens&amp;rft_id=https%3A%2F%2Fexample.net%2Fsapiens"></span>
</body></html>`;
        const { layer } = stubRouter({ [START]: redirect(next), [next]: html(claims) });
        const found = expectSome(yield* byUrl(layer, START), "page metadata");
        expect(expectSome(found.page, "a page record").URL).toBe(next);
        expect(found.coins).toHaveLength(1);
        expect(found.coins[0]?.URL).not.toBe(next);
      }),
  );

  it.effect("accepts application/xhtml+xml", () =>
    Effect.gen(function* () {
      const { layer } = stubRouter({ [START]: html(PAGE, "application/xhtml+xml") });
      const found = expectSome(yield* byUrl(layer, START), "page metadata");
      expect(Option.isSome(found.page)).toBe(true);
    }),
  );

  it.effect("returns Option.none on a clean 404", () =>
    Effect.gen(function* () {
      const { layer } = stubRouter({});
      expect(Option.isNone(yield* byUrl(layer, START))).toBe(true);
    }),
  );

  it.effect(
    "follows a redirect to a public host by hand, the page URL being the one that answered",
    () =>
      Effect.gen(function* () {
        const next = "https://www.example.com/articles/1";
        const { layer, urls, redirects } = stubRouter({
          [START]: redirect("//www.example.com/articles/1", 301),
          [next]: html(),
        });
        const found = expectSome(yield* byUrl(layer, START), "page metadata");
        expect(expectSome(found.page, "a page record").URL).toBe(next);
        expect(urls).toEqual([START, next]);
        expect(redirects).toEqual(["manual", "manual"]);
      }),
  );

  it.effect.each([307, 308])("follows a %i redirect by hand", (status) =>
    Effect.gen(function* () {
      const next = "https://www.example.com/articles/1";
      const { layer, urls, redirects } = stubRouter({
        [START]: redirect(next, status),
        [next]: html(),
      });
      yield* byUrl(layer, START);
      expect(urls).toEqual([START, next]);
      expect(redirects).toEqual(["manual", "manual"]);
    }),
  );

  it.effect.each([300, 304, 305, 306])("does not follow a non-redirect %i response", (status) =>
    Effect.gen(function* () {
      const next = "https://www.example.com/articles/1";
      const { layer, urls } = stubRouter({
        [START]: redirect(next, status),
        [next]: html(),
      });
      const failure = yield* Effect.flip(byUrl(layer, START));
      expect(failure).toMatchObject({ description: `upstream returned HTTP ${status}` });
      expect(urls).toEqual([START]);
    }),
  );

  it.effect.each([
    ["an unparseable URL", "not a url"],
    ["the ftp scheme", "ftp://example.org/paper"],
    ["the file scheme", "file:///etc/passwd"],
    ["the javascript scheme", "javascript:alert(1)"],
    ["embedded credentials", "https://user:secret@example.org/paper"],
    ["a non-default port", "https://example.org:8443/paper"],
    ["a non-default http port", "http://example.org:8080/paper"],
    ["IPv4 loopback", "http://127.0.0.1/admin"],
    ["IPv4 loopback in decimal", "http://2130706433/"],
    ["IPv4 loopback in hex", "http://0x7f.1/"],
    ["this network", "http://0.0.0.0/"],
    ["10/8", "http://10.1.2.3/"],
    ["172.16/12", "http://172.20.0.1/"],
    ["192.168/16", "http://192.168.1.1/"],
    ["carrier-grade NAT", "http://100.64.0.1/"],
    ["the cloud metadata address", "http://169.254.169.254/latest/meta-data/"],
    ["multicast", "http://224.0.0.1/"],
    ["the broadcast address", "http://255.255.255.255/"],
    ["IPv6 loopback", "http://[::1]/"],
    ["IPv6 unspecified", "http://[::]/"],
    ["IPv4-mapped loopback", "http://[::ffff:127.0.0.1]/"],
    ["IPv6 link-local", "http://[fe80::1]/"],
    ["IPv6 unique-local", "http://[fd12:3456::1]/"],
    ["NAT64 of a private address", "http://[64:ff9b::a00:1]/"],
    ["6to4 of loopback", "http://[2002:7f00:1::1]/"],
    ["IPv6 benchmarking", "http://[2001:2::1]/"],
    ["IPv6 documentation (3fff::/20)", "http://[3fff::1]/"],
    ["localhost", "http://localhost/"],
    ["localhost with a trailing dot", "http://localhost./"],
    ["localhost with multiple trailing dots", "http://localhost../"],
    ["a .localhost name", "http://app.localhost/"],
    ["a .local name", "http://printer.local/"],
    ["an .internal name", "http://metadata.google.internal/computeMetadata/v1/"],
    ["an .internal name with multiple trailing dots", "http://service.internal../"],
    ["a .home.arpa name", "http://router.home.arpa/"],
    ["a single-label host", "http://intranet/"],
  ] as const)("refuses %s with RefusedUrl before any request", ([, url]) =>
    Effect.gen(function* () {
      const { layer, urls } = stubRouter({});
      const failure = yield* Effect.flip(byUrl(layer, url));
      expect(failure).toBeInstanceOf(RefusedUrl);
      expect(urls).toEqual([]);
    }),
  );

  it.effect("redacts credentials, query and fragment from RefusedUrl", () =>
    Effect.gen(function* () {
      const credential = yield* Effect.flip(
        byUrl(stubRouter({}).layer, "https://user:secret@example.org/paper"),
      );
      assert(Schema.is(RefusedUrl)(credential));
      expect(credential).toMatchObject({
        url: "https://example.org/paper",
        reason: "embedded credentials",
      });
      expect(credential.url).not.toContain("secret");
      expect(credential.reason).not.toContain("secret");
      expect(String(credential)).not.toContain("secret");
      const query = yield* Effect.flip(
        byUrl(stubRouter({}).layer, "https://example.org:8443/paper?api_key=secret#access_token"),
      );
      assert(Schema.is(RefusedUrl)(query));
      expect(query).toMatchObject({ url: "https://example.org:8443/paper" });
      expect(query.url).not.toContain("secret");
      expect(query.url).not.toContain("access_token");
      expect(query.reason).not.toContain("secret");
      expect(String(query)).not.toContain("secret");
      expect(String(query)).not.toContain("access_token");
    }),
  );

  it.effect("does not echo an unparseable URL in RefusedUrl", () =>
    Effect.gen(function* () {
      const failure = yield* Effect.flip(byUrl(stubRouter({}).layer, "not a url"));
      expect(failure).toMatchObject({ url: "<unparseable URL>", reason: "an unparseable URL" });
      expect(String(failure)).not.toContain("not a url");
    }),
  );

  it.effect("strips sensitive headers on a cross-origin redirect", () =>
    Effect.gen(function* () {
      const next = "https://www.example.com/articles/1";
      const { layer, requests } = stubRouter({ [START]: redirect(next), [next]: html() });
      const found = yield* Effect.gen(function* () {
        const client = yield* HttpClient.HttpClient;
        const secured = client.pipe(
          HttpClient.filterStatusOk,
          HttpClient.mapRequest(HttpClientRequest.setHeader("authorization", "Bearer secret")),
          HttpClient.mapRequest(HttpClientRequest.setHeader("proxy-authorization", "Basic secret")),
          HttpClient.mapRequest(HttpClientRequest.setHeader("cookie", "session=secret")),
        );
        return yield* lookupWebPage(secured, START);
      }).pipe(withLayer(layer));
      expectSome(found, "page metadata");
      expect(requests).toHaveLength(2);
      expect(requests[0]?.headers.get("authorization")).toBe("Bearer secret");
      expect(requests[0]?.headers.get("proxy-authorization")).toBe("Basic secret");
      expect(requests[0]?.headers.get("cookie")).toBe("session=secret");
      expect(requests[1]?.headers.get("authorization")).toBeNull();
      expect(requests[1]?.headers.get("proxy-authorization")).toBeNull();
      expect(requests[1]?.headers.get("cookie")).toBeNull();
      expect(requests[1]?.headers.get("accept")).toContain("text/html");
    }),
  );

  it.effect("strips fetch default credentials on a cross-origin redirect", () =>
    Effect.gen(function* () {
      const next = "https://www.example.com/articles/1";
      const { layer, requests } = stubRouter({ [START]: redirect(next), [next]: html() });
      const defaults = Layer.succeed(FetchHttpClient.RequestInit, {
        headers: {
          authorization: "Bearer default",
          "proxy-authorization": "Basic default",
          cookie: "session=default",
        },
      });
      const found = yield* Effect.gen(function* () {
        const client = yield* HttpClient.HttpClient;
        return yield* lookupWebPage(client.pipe(HttpClient.filterStatusOk), START);
      }).pipe(withLayer(Layer.merge(layer, defaults)));
      expectSome(found, "page metadata");
      expect(requests[0]?.headers.get("authorization")).toBe("Bearer default");
      expect(requests[0]?.headers.get("proxy-authorization")).toBe("Basic default");
      expect(requests[0]?.headers.get("cookie")).toBe("session=default");
      expect(requests[1]?.headers.get("authorization")).toBeNull();
      expect(requests[1]?.headers.get("proxy-authorization")).toBeNull();
      expect(requests[1]?.headers.get("cookie")).toBeNull();
    }),
  );

  it.effect("rewrites the method and removes the body on a 303 redirect", () =>
    Effect.gen(function* () {
      const next = "https://example.org/next";
      const { layer, requests } = stubRouter({
        [START]: redirect(next, 303),
        [next]: html(),
      });
      const found = yield* Effect.gen(function* () {
        const client = yield* HttpClient.HttpClient;
        const posting = client.pipe(
          HttpClient.mapRequest(HttpClientRequest.setMethod("POST")),
          HttpClient.mapRequest(HttpClientRequest.setBody(HttpBody.text("payload", "text/plain"))),
          HttpClient.mapRequest(HttpClientRequest.setHeader("content-encoding", "gzip")),
          HttpClient.mapRequest(HttpClientRequest.setHeader("content-language", "en")),
          HttpClient.mapRequest(HttpClientRequest.setHeader("content-location", "/payload")),
        );
        return yield* lookupWebPage(posting, START);
      }).pipe(withLayer(layer));
      expectSome(found, "page metadata");
      expect(requests.map((request) => request.method)).toEqual(["POST", "GET"]);
      expect(requests[0]?.body).not.toBeNull();
      expect(requests[1]?.body).toBeNull();
      expect(requests[1]?.headers.get("content-type")).toBeNull();
      expect(requests[1]?.headers.get("content-encoding")).toBeNull();
      expect(requests[1]?.headers.get("content-language")).toBeNull();
      expect(requests[1]?.headers.get("content-location")).toBeNull();
    }),
  );

  it.effect("cancels an intermediate response body before following its redirect", () =>
    Effect.gen(function* () {
      const next = "https://www.example.com/articles/1";
      let cancelled = false;
      const fetch: typeof globalThis.fetch = (input, init) => {
        const request = new Request(input, init);
        if (request.url !== START) {
          return Promise.resolve(
            new Response(PAGE, {
              status: 200,
              headers: { "content-type": "text/html; charset=utf-8" },
            }),
          );
        }
        return Promise.resolve(
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(new TextEncoder().encode("redirect"));
              },
              cancel() {
                cancelled = true;
              },
            }),
            { status: 302, headers: { location: next } },
          ),
        );
      };
      const layer = FetchHttpClient.layer.pipe(
        Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)),
      );
      yield* byUrl(layer, START);
      expect(cancelled).toBe(true);
    }),
  );

  it.effect.each([
    ["a loopback address", "https://127.0.0.1/"],
    ["the metadata address over http", "http://169.254.169.254/latest/meta-data/"],
    ["an IPv6 unique-local address", "https://[fc00::1]/"],
    ["localhost", "http://localhost:80/"],
    ["a host with credentials", "https://user:pw@example.com/"],
    ["a non-default port", "https://example.com:8443/"],
    ["the file scheme", "file:///etc/passwd"],
    ["an HTTPS-to-HTTP downgrade", "http://example.org/paper"],
    ["an unparseable location", "https://[bad"],
  ] as const)("refuses a redirect to %s with LookupFailed", ([, location]) =>
    Effect.gen(function* () {
      const { layer, urls } = stubRouter({ [START]: redirect(location) });
      const failure = yield* Effect.flip(byUrl(layer, START));
      expect(failure).toBeInstanceOf(LookupFailed);
      expect(failure).toMatchObject({ source: "web" });
      expect(urls).toEqual([START]);
    }),
  );

  it.effect(
    "fails on a redirect loop after five redirects, and on a redirect without a location",
    () =>
      Effect.gen(function* () {
        const loop = stubRouter({ [START]: redirect(START) });
        expect(yield* Effect.flip(byUrl(loop.layer, START))).toBeInstanceOf(LookupFailed);
        expect(loop.urls).toHaveLength(6);
        const bare = stubRouter({ [START]: { status: 303, body: {} } });
        expect(yield* Effect.flip(byUrl(bare.layer, START))).toBeInstanceOf(LookupFailed);
      }),
  );

  it.effect.each([
    ["JSON", "application/json"],
    ["plain text", "text/plain"],
    ["an image", "image/png"],
  ])("refuses a %s response", ([, contentType]) =>
    Effect.gen(function* () {
      const { layer } = stubRouter({ [START]: html(PAGE, contentType) });
      const failure = yield* Effect.flip(byUrl(layer, START));
      expect(failure).toBeInstanceOf(LookupFailed);
      expect(failure).toMatchObject({ description: expect.stringContaining("not an HTML page") });
    }),
  );

  it.effect("fails on an upstream 5xx", () =>
    Effect.gen(function* () {
      const { layer } = stubRouter({ [START]: { ...html(), status: 503 } });
      expect(yield* Effect.flip(byUrl(layer, START))).toBeInstanceOf(LookupFailed);
    }),
  );

  it.effect("refuses a body declared larger than the cap before reading it", () =>
    Effect.gen(function* () {
      const { layer } = stubRouter({
        [START]: { ...html(), headers: { "content-length": String(MAX_INPUT_LENGTH + 1) } },
      });
      const failure = yield* Effect.flip(byUrl(layer, START));
      expect(failure).toBeInstanceOf(LookupFailed);
      expect(failure).toMatchObject({ description: expect.stringContaining("larger than") });
    }),
  );

  it.effect("stops reading a body that streams past the cap", () =>
    Effect.gen(function* () {
      const { layer } = stubRouter({ [START]: html("x".repeat(MAX_INPUT_LENGTH + 1)) });
      const failure = yield* Effect.flip(byUrl(layer, START));
      expect(failure).toBeInstanceOf(LookupFailed);
      expect(failure).toMatchObject({ description: expect.stringContaining("larger than") });
    }),
  );

  describe("with a resolver", () => {
    it.effect("fetches a host that resolves only to public addresses", () =>
      Effect.gen(function* () {
        const { layer, urls } = stubRouter({ [START]: html() });
        const resolveAddresses = resolving({
          "example.org": ["93.184.215.14", "2606:2800::1", "::ffff:8.8.8.8"],
        });
        yield* byUrl(layer, START, { resolveAddresses });
        expect(urls).toEqual([START]);
      }),
    );

    it.effect.each<readonly [string, readonly string[]]>([
      ["a private address", ["93.184.215.14", "10.0.0.5"]],
      ["IPv6 loopback", ["::1"]],
      ["no address", []],
      ["an unrecognised address", ["not-an-ip"]],
    ])("refuses a host that resolves to %s", ([, addresses]) =>
      Effect.gen(function* () {
        const { layer, urls } = stubRouter({ [START]: html() });
        const resolveAddresses = resolving({ "example.org": addresses });
        expect(yield* Effect.flip(byUrl(layer, START, { resolveAddresses }))).toBeInstanceOf(
          RefusedUrl,
        );
        expect(urls).toEqual([]);
      }),
    );

    it.effect("refuses a host that fails to resolve", () =>
      Effect.gen(function* () {
        const { layer } = stubRouter({ [START]: html() });
        expect(
          yield* Effect.flip(byUrl(layer, START, { resolveAddresses: resolving({}) })),
        ).toBeInstanceOf(RefusedUrl);
      }),
    );

    it.effect("re-checks a redirect hop's resolved addresses", () =>
      Effect.gen(function* () {
        const next = "https://rebind.example.net/x";
        const { layer, urls } = stubRouter({ [START]: redirect(next), [next]: html() });
        const resolveAddresses = resolving({
          "example.org": ["93.184.215.14"],
          "rebind.example.net": ["169.254.169.254"],
        });
        expect(yield* Effect.flip(byUrl(layer, START, { resolveAddresses }))).toBeInstanceOf(
          LookupFailed,
        );
        expect(urls).toEqual([START]);
      }),
    );
  });

  describe("time limit", () => {
    it.effect("fails when the response never arrives", () =>
      Effect.gen(function* () {
        const failure = yield* timesOut(hanging(() => new Promise<Response>(() => {})));
        expect(failure).toBeInstanceOf(LookupFailed);
        expect(failure).toMatchObject({ description: "timed out" });
      }),
    );

    it.effect("fails when the body never finishes", () =>
      Effect.gen(function* () {
        const failure = yield* timesOut(hanging(endless));
        expect(failure).toBeInstanceOf(LookupFailed);
        expect(failure).toMatchObject({ description: "timed out" });
      }),
    );
  });
});

/** A layer whose fetch answers every request with `respond()`. */
const answering = (respond: () => Response): Layer.Layer<HttpClient.HttpClient> =>
  FetchHttpClient.layer.pipe(
    Layer.provide(Layer.succeed(FetchHttpClient.Fetch, () => Promise.resolve(respond()))),
  );

describe("BiblioLookup.byUrl over a raw response", () => {
  it.effect("refuses a response with no content type", () =>
    Effect.gen(function* () {
      const layer = answering(() => new Response(null, { status: 200 }));
      const failure = yield* Effect.flip(byUrl(layer, START));
      expect(failure).toBeInstanceOf(LookupFailed);
      expect(failure).toMatchObject({ description: expect.stringContaining("no content type") });
    }),
  );

  it.effect("does not echo an upstream content type in LookupFailed", () =>
    Effect.gen(function* () {
      const layer = answering(
        () =>
          new Response(null, {
            status: 200,
            headers: { "content-type": "text/plain secret" },
          }),
      );
      const failure = yield* Effect.flip(byUrl(layer, START));
      expect(failure).toMatchObject({
        description: "not an HTML page (unsupported content type)",
      });
      expect(String(failure)).not.toContain("secret");
    }),
  );

  it.effect("fails when the body stream errors part-way", () =>
    Effect.gen(function* () {
      const layer = answering(
        () =>
          new Response(
            new ReadableStream<Uint8Array>({
              pull: (controller) => controller.error(new TypeError("connection reset")),
            }),
            { status: 200, headers: { "content-type": "text/html" } },
          ),
      );
      const failure = yield* Effect.flip(byUrl(layer, START));
      expect(failure).toBeInstanceOf(LookupFailed);
      expect(failure).toMatchObject({ description: "failed to read the response" });
    }),
  );
});

describe("addressRefusal", () => {
  it.each([
    "8.8.8.8",
    "93.184.215.14",
    "2606:4700:4700::1111",
    "2a00:1450::1",
    "::ffff:8.8.8.8",
    "::FFFF:8.8.4.4",
    "3fff:1000::1",
    "2001:2:1::1",
  ])("accepts the public address %s", (address) => {
    expect(Option.isNone(addressRefusal(address))).toBe(true);
  });

  it.each([
    "127.0.0.1",
    "192.0.2.1",
    "198.18.0.1",
    "fec0::1",
    "ff02::1",
    "2001:db8::1",
    "2001::1",
    "100::1",
    "::ffff:a9fe:a9fe",
    "64:ff9b:1::1",
    "::ffff:10.0.0.1",
    "::ffff:169.254.169.254",
    "64:ff9b::127.0.0.1",
    "2001:2::1",
    "3fff::1",
    "3fff:fff::1",
    "::ffff:1.2.3.999",
    "1.2.3",
    "256.1.1.1",
    "1::2::3",
    "1:2:3:4:5:6:7:8:9",
  ])("refuses %s", (address) => {
    expect(Option.isSome(addressRefusal(address))).toBe(true);
  });
});
