# Lookup and embedded metadata

The `BiblioLookup` service and the per-source functions from `@thomasfosterau/effect-bib/Sources`, and `readEmbeddedMetadata` from `@thomasfosterau/effect-bib/Embedded`.

Snippets are excerpts of JSDoc `@example`s in the source, which CI compiles and executes (`vp run -r docgen`); variables an example defines earlier (`record`, `outcomes`, `article`, …) are elided here. Per-export detail (signatures, defaults, bounds) is in the doc comments, which show on hover and ship in the package `.d.ts`.

## The service

**`BiblioLookup`** — `Context.Service` with `byIsbnRecord(isbn: string)`, `byDoiRecord(doi: string)`, `byDoiCsl(doi: string)` → `Effect<Option<BiblioRecord>, LookupError>` `byPmid(pmid: string)`, `byArxiv(id: string)`, `byIdentifier(value: string)` → `Effect<Option<BiblioRecord>, LookupError>`, `byDois(dois: ReadonlyArray<Doi>)` → `Effect<HashMap<Doi, BiblioRecord>, LookupError>` and `byTitle(query: string)` → `Effect<readonly BiblioRecord[], LookupError>`. Each method decodes the raw identifier first and fails with `InvalidIdentifier` before any request; a clean upstream 404 is `Option.none()`; `byTitle` never fails on an empty result. `byDoiCsl` asks `https://doi.org` itself for the DOI's CSL-JSON by content negotiation (`Accept: application/vnd.citationstyles.csl+json`), which the DOI's own registration agency answers — Crossref, DataCite or mEDRA — so it reaches DOIs Crossref's API does not hold; the record carries `provenance: { source: "csl-json", retrievedBy: { identifierType: "doi", endpoint: "https://doi.org" } }`.

## Searching by title

**`byTitle(query)`** returns OpenAlex's ten best candidates. **`byTitleStream(query)`** → `Stream<BiblioRecord, LookupError>` goes on through the rest, best first. It asks for a page of 100 only when the stream reaches it, so bound it: `lookup.byTitleStream(query).pipe(Stream.take(50))` makes one request. Each page counts towards the limits and is retried on its own.

OpenAlex allows [only the first page without an API key](https://help.openalex.org/api/paging/). Without `credentials.openAlexApiKey`, a search with more than 100 results gives the first 100 and then fails with `LookupFailed` (`Status` 401).

## PubMed and arXiv

**`byPmid(pmid)`** asks PubMed, through NCBI's [E-utilities](https://www.ncbi.nlm.nih.gov/books/NBK25499/), for the article's MEDLINE record and reads it with `parseMedline`, so the fields match an imported `.nbib` file, `PMC` id and DOI included. The record carries `provenance: { source: "medline", retrievedBy: { identifierType: "pmid", … } }`. Lookups made at the same moment share a request, up to 200 PMIDs each. NCBI asks callers to name themselves, so each request sends `contact` as its `tool` and `email` parameters.

**`byArxiv(id)`** takes a new or old id (`2101.01234`, `hep-th/9901001`), with or without a version, and resolves [the DOI arXiv registers](https://info.arxiv.org/help/doi.html) for it (`10.48550/arXiv.<id>`) the way `byDoiCsl` does, under the `doi` source's limit. arXiv has one DOI for all of an article's versions, so the record describes the latest one and its `identifiers.arxiv` has no version. arXiv's own API is not used: [its terms](https://info.arxiv.org/help/api/tou.html) allow one request every three seconds over all of your machines.

## Any identifier

**`byIdentifier(value)`** looks up whichever of these the value is, by the decoders in `Identifiers`, and fails with `InvalidIdentifier { kind: "unknown" }` before any request when it is none of them:

| Value | Looked up by |
| --- | --- |
| DOI, or a `doi.org` address | `byDoiRecord`, then `byDoiCsl` when Crossref does not hold it |
| arXiv id, or an `arxiv.org` address | `byArxiv` |
| PMCID (`PMC3159421`) | the PMID the [PMC ID Converter](https://pmc.ncbi.nlm.nih.gov/tools/id-converter-api) gives, or else the DOI |
| ISBN | `byIsbnRecord` |
| PMID (digits, `PMID:` optional) | `byPmid` |
| any other `http(s)` address | `byUrl`, returning the page's record |

A web address is fetched under the [request policy](#fetching-a-page-byurl-and-the-request-policy), so take care with values from people you don't trust: read what the policy does not cover first.

## Many DOIs

**`byDois(dois)`** asks OpenAlex for up to 100 DOIs in each request and returns the records it found, by DOI. A DOI it does not know is left out of the map; a request that fails fails the whole call. Use it to complete a reference list. Its records come from OpenAlex, so they can differ from `byDoiRecord`'s, which come from Crossref.

**`byDoiRecord`** lookups made at the same moment (`Effect.forEach(…, { concurrency: "unbounded" })`) also share requests to Crossref, up to 100 DOIs each, and give the same records as lookups made one by one. A DOI missing from the shared answer is asked for by itself, because only that request follows a DOI that another has replaced. A lookup on its own waits for nothing and makes a request of its own.

A DOI containing `,` or `|`, which a filter cannot hold, always has a request of its own.

## Fetching a page: `byUrl` and the request policy

**`byUrl(url: string)`** → `Effect<Option<EmbeddedMetadata>, LookupError>` fetches a publisher's page and reads it with `readEmbeddedMetadata`; the page record's `URL` is the URL that finally answered (even when the page names another), and a clean 404 is `Option.none()`. Because the caller picks the URL, the fetch runs under the library's own request policy (it does not rely on your `HttpClient`):

- **Refused before any request, with `RefusedUrl { url, reason }`:** a scheme other than `http` / `https`; credentials in the URL; a non-default port; an IP literal in a private, loopback, link-local (cloud metadata `169.254.169.254` included), unique-local, carrier-grade NAT, multicast, documentation or reserved range (also as an IPv4-mapped, NAT64 or 6to4 IPv6 address, and in decimal or hex spellings); `localhost`, a single-label host, or a `.localhost`, `.local`, `.internal`, `.home.arpa`, `.localdomain` or `.lan` name.
- **Redirects** are never followed by `fetch`: each `Location` is checked against the same policy and followed by hand, at most five deep. A refused redirect, a sixth one or one without a location fails with `LookupFailed`.
- **Bounds:** ten seconds for the whole exchange, redirects and body included; a body of at most `MAX_INPUT_LENGTH` bytes, read as a stream and stopped at the cap; a `text/html` or `application/xhtml+xml` content type. Anything else is a `LookupFailed { source: "web" }`.
- **Identity:** `byUrl` sends `User-Agent: <product>` only, never the contact email, since the host is arbitrary.
- **Host names are checked as written unless you pass a resolver.** `options.resolveAddresses` (`(hostname) => Effect<readonly string[]>`) is called for each hop's host; any refused address or no address refuses the hop. The resolver cannot fail: answer a failed lookup with no addresses, which refuses the hop. A Worker cannot resolve DNS, so without the hook a public-looking name that resolves to a private address **is fetched**: the policy is fail-open for host names. On Node, pass a resolver such as `(host) => Effect.tryPromise(() => dns.promises.lookup(host, { all: true })).pipe(Effect.map((all) => all.map((a) => a.address)), Effect.orElseSucceed(() => []))`.
- **DNS rebinding is the transport's to close.** The resolver is a best-effort pre-check: the connection resolves the name again, so a host can answer the check with a public address and the connection with a private one. The library does not pin the connection, so `./Sources` stays Worker-safe. A Node caller who needs the guarantee supplies, through `biblioLookupClientLayer`, an `HttpClient` whose dispatcher checks the address it actually connects to, for example an undici `Agent` with a guarded `connect.lookup`:

  ```ts skip-type-checking
  import { lookup } from "node:dns";
  import { Agent } from "undici";
  import * as Layer from "effect/Layer";
  import { FetchHttpClient } from "effect/http";

  // `isPublic` is your range check: refuse private, loopback, link-local,
  // unique-local and reserved addresses, as the library's policy does.
  const agent = new Agent({
    connect: {
      lookup: (hostname, options, callback) =>
        lookup(hostname, { ...options, all: true }, (error, addresses) => {
          if (error) return callback(error, []);
          const refused = addresses.find(({ address }) => !isPublic(address));
          return refused
            ? callback(new Error(`refused ${hostname}: ${refused.address}`), [])
            : callback(null, addresses);
        }),
    },
  });
  const pinned = FetchHttpClient.layer.pipe(
    Layer.provide(
      Layer.succeed(FetchHttpClient.Fetch, (input, init) =>
        fetch(input, { ...init, dispatcher: agent }),
      ),
    ),
  );
  const lookupLayer = biblioLookupClientLayer({ contact }).pipe(Layer.provide(pinned));
  ```

`byDoiCsl` uses the same policy for its redirects (the resolver included, when you pass one), on top of its registration-agency allow-list, and the same time and size bounds. The fixed-host OpenLibrary, Crossref and OpenAlex JSON lookups also have a ten-second timeout and a `MAX_INPUT_LENGTH`-byte streamed body cap.

## Layers and contact

**`biblioLookupLayer(options): Layer<BiblioLookup>`** — production, over `FetchHttpClient` (the global fetch). **`biblioLookupClientLayer(options): Layer<BiblioLookup, never, HttpClient>`** — over whatever `HttpClient` is in context, which is how a test injects a stubbed fetch. Both attach `acceptJson`, `filterStatusOk` and a polite `User-Agent` built from the required `options.contact`. Each call builds a new layer, so build it once and share it.

**`LookupContact`** — `{ product, email }`, who is making the lookups. Every request sends `User-Agent: <product> (mailto:<email>)`, and OpenAlex requests also send `mailto=<email>`. Crossref gives callers with an address its polite pool, whose limits are counted per address, and both can reach you about your traffic. Use your own application's name and address; the package ships no default.

```ts
const program = Effect.gen(function* () {
  const lookup = yield* BiblioLookup;
  return yield* lookup.byIsbnRecord("978-0-06-231609-7");
});
const lookupLayer = biblioLookupLayer({
  contact: { product: "my-app/1.0", email: "ops@example.org" },
});
program.pipe(Effect.provide(lookupLayer)); // Effect<Option<BiblioRecord>, LookupError>
```

**`credentials`** holds API keys as `Redacted` values. `openAlexApiKey` is sent as `Authorization: Bearer` on every OpenAlex request and nowhere else, and never appears in an error, span or log. OpenAlex works without a key, but [a free one](https://help.openalex.org/api/authentication/) allows three times the requests a second and ten times the daily budget. When the daily budget is spent, lookups fail with `Status` 429. `ncbiApiKey` allows 10 PubMed requests a second instead of 3. NCBI takes it only as the `api_key` query parameter: this package keeps it out of errors, spans and logs, but an `HttpClient` of your own that logs request URLs would log it.

```ts skip-type-checking
const lookupLayer = biblioLookupLayer({
  contact,
  credentials: { openAlexApiKey: Redacted.make(key) },
});
```

## Errors

**Errors** — `InvalidIdentifier { kind: "isbn" | "doi" | "arxiv" | "pmid" | "unknown", value }` and `RefusedUrl { url, reason }` (fix the input, don't retry) and `LookupFailed { source: LookupSource, reason, description }` (an upstream failure); `LookupError` is their union and `LookupSource` is `"openlibrary" | "crossref" | "openalex" | "doi" | "web" | "pubmed"`. A `RefusedUrl` omits credentials, query and fragment from `url`, and uses `<unparseable URL>` for unparseable input. `LookupFailed.description` contains only a fixed reason, status or source name: never a request URL, contact parameter, credential or unnecessary upstream response detail, so errors are safe to log.

**`LookupFailed.reason`** says which kind of failure it was, for `Effect.catchReason("LookupFailed", …)`:

| Tag | Fields | When | Retried |
| --- | --- | --- | --- |
| `Transport` |  | the connection failed or broke | yes |
| `Status` | `status`, `retryAfter: Option<Duration>` | a status that is neither a success nor a 404 | 408, 429, 500, 502, 503, 504 |
| `Timeout` |  | the exchange ran past ten seconds | yes |
| `UnexpectedBody` |  | the wrong media type, not JSON, or JSON of another shape | no |
| `TooLarge` | `maxBytes` | the body ran past the cap | no |
| `Redirect` |  | a redirect was refused, one too many, or had no usable location | no |

## Limits and retry

Both are shared by every lookup through the layer, so build the layer once. Crossref, OpenAlex and PubMed are limited by default, to what they publish for callers like you (checked on 24 December 2026):

| Service | Caller | Requests for one record | Requests for a list | At once |
| --- | --- | --- | --- | --- |
| Crossref | gives an email address in `contact` | 10 a second | 3 a second | 3 |
| Crossref | gives none | 5 a second | 1 a second | 1 |
| OpenAlex | has a key in `credentials` | 30 a second | the same 30 | no limit |
| OpenAlex | has none | 10 a second | the same 10 | no limit |
| PubMed | has a key in `credentials` | 10 a second | the same 10 | no limit |
| PubMed | has none | 3 a second | the same 3 | no limit |

Sources: Crossref's [December 2025](https://crossref.org/blog/announcing-changes-to-rest-api-rate-limits/) and [July 2026](https://community.crossref.org/t/refining-rest-api-limits-for-improved-stability-and-reliability/16137) announcements, OpenAlex's [authentication page](https://help.openalex.org/api/authentication/), and NLM on [E-utilities limits](https://support.nlm.nih.gov/knowledgebase/article/KA-05317/en-us). When Crossref's `x-rate-limit-limit` and `x-rate-limit-interval` headers state a slower rate, that kind of request slows to match until they state a faster one; they never raise it above the table. The other sources are not limited by default, and nothing is retried unless you ask.

```ts skip-type-checking
const lookupLayer = biblioLookupLayer({
  contact,
  limits: {
    openlibrary: { concurrency: 1, rate: { requests: 1, interval: "1 second" } },
    openalex: { rate: { requests: 5, interval: "1 second" } }, // instead of the default
  },
  retry: {}, // the defaults: 3 retries from 500 ms, at most 30 seconds apart
});
```

- **`limits`** sets how fast each source may be asked: `concurrency` is the most requests in flight, and `rate` the most started in any `interval`. A source you name gets your limit alone, for every kind of request and whatever its headers say; `{}` lifts the default. Requests over a limit wait in order, and the wait is not part of the ten-second timeout. Retries and the follow-up requests of one lookup (OpenLibrary's authors) count; the redirects of one request do not count again.
- **`retry`** repeats the failures the table marks, with exponential, jittered backoff. A `Retry-After` header, in seconds or as a date, is waited out in full; if it asks for longer than `maxDelay`, the lookup fails at once with the wait in `reason.retryAfter`. Only the failed request is repeated, not the whole lookup.
- **The per-source functions** below have neither, defaults included: they run each request once, as soon as they are called.
- **Caching** is left to you, since only the application knows how stale a record may be: wrap a method with Effect's `Cache.make({ lookup, capacity, timeToLive })`.

## Tracing

Each request is a `BiblioLookup.request` span with one attribute, `biblio.source`. Effect's own HTTP client spans are off for these requests, and no trace headers are sent, because those spans record the request URL, which holds the search text and, for OpenAlex, your contact address.

## Per-source functions

**Per-source functions** (take an already-composed `HttpClient` and a proven identifier): `lookupOpenLibraryByIsbn(client, isbn)`, `lookupCrossrefByDoi(client, doi)`, `lookupDoiCsl(client, doi, { resolveAddresses? })`, `lookupWebPage(client, url, { resolveAddresses? })`, `lookupOpenAlexByDoi(client, doi, contact)`, `searchOpenAlexByTitle(client, query, contact)`, `streamOpenAlexByTitle(client, query, contact)` (the OpenAlex ones send `contact.email` as `mailto`; the User-Agent, and an OpenAlex key, are whatever your client sets). The lenient response schemas (`OpenLibraryEdition`, `OpenLibraryAuthor`, `CrossrefResponse`, `OpenAlexWork`, `OpenAlexSearchResponse`) and normalisers (`normaliseOpenLibraryRecord`, `normaliseCrossrefRecord`, `normaliseOpenAlexRecord`) are exported so a consumer can drive them against recorded fixtures.

## Embedded metadata

**`readEmbeddedMetadata(html, options?): EmbeddedMetadata`** reads the citation metadata a web page carries: `{ page, coins }`, where `page` is the record for the page itself (`Option<BiblioRecord>`) and `coins` one record per COinS span (`<span class="Z3988" title="…">`, an OpenURL ContextObject; a list page cites many works). The page record comes from the first source that has a title, in order: the Highwire Press `<meta name="citation_…">` tags publishers write for Google Scholar, schema.org JSON-LD (`<script type="application/ld+json">`: `ScholarlyArticle`, `Book`, `Chapter`, `Dataset`, … with their authors, ORCIDs and the periodical, volume and issue they are part of, `@graph` included), then Dublin Core `<meta name="DC.…">` tags; any field it lacks is filled from the others, and `options.url` becomes its `URL` when the page names none. A `URL` is kept only as an absolute `http(s)` link (a relative one resolved against `options.url`); a `javascript:`, `data:` or other link is dropped, from every source. Every value goes through `fromCslJson`, so text is sanitised and identifiers validated; records carry `provenance: { source: "html", retrievedBy?: { identifierType: "url", identifier: options.url } }`. Pure and total: the page is scanned as text in linear time and never executed (an opening tag longer than 64 KiB is skipped), a page with no metadata yields `{ page: Option.none(), coins: [] }`, a page longer than `options.maxInputLength` (default `MAX_INPUT_LENGTH`) yields nothing, and `options.maxRecords` (default `MAX_RECORDS`) caps the COinS records.

```ts
const html = `<html><head>
  <meta name="citation_title" content="Structure of Scientific Revolutions">
  <meta name="citation_author" content="Kuhn, Thomas S.">
  <meta name="citation_doi" content="10.1037/0003-066X.59.1.29">
</head></html>`;
const { page } = readEmbeddedMetadata(html, { url: "https://example.org/kuhn" });
assert.strictEqual(Option.getOrThrow(page).identifiers.doi, "10.1037/0003-066x.59.1.29");
```
