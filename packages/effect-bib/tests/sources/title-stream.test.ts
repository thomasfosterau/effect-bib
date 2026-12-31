/**
 * Paging through a title search: OpenAlex is a stub `HttpClient` that serves
 * the given pages by cursor.
 */

import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import type * as Schema from "effect/Schema";
import { HttpClient, HttpClientResponse } from "effect/http";
import { type BiblioRecord } from "@thomasfosterau/effect-bib/Record";
import {
  BiblioLookup,
  biblioLookupClientLayer,
  type LookupError,
} from "@thomasfosterau/effect-bib/Sources";
import { withLayer } from "./stub-http.ts";

/** Serves `pages` by the cursor that asks for them (`*` first); any other is a 401, as without a key. */
const openAlex = (pages: Readonly<Record<string, Schema.Json>>) => {
  const cursors: string[] = [];
  const requests: { readonly url: URL; readonly key: Option.Option<string> }[] = [];
  const client = HttpClient.make((request, url) =>
    Effect.sync(() => {
      const cursor = url.searchParams.get("cursor") ?? "";
      const page = pages[cursor];
      cursors.push(cursor);
      requests.push({ url, key: Option.fromUndefinedOr(request.headers["authorization"]) });
      return HttpClientResponse.fromWeb(
        request,
        page === undefined ? Response.json({}, { status: 401 }) : Response.json(page),
      );
    }),
  );
  return { cursors, requests, layer: Layer.succeed(HttpClient.HttpClient, client) };
};

const page = (titles: readonly string[], next?: string) => ({
  // OpenAlex sends `null` after the last page.
  meta: { next_cursor: next ?? null },
  results: Array.map(titles, (title) => ({ title, type: "article" })),
});

/** Runs `use` over the titles a search streams. */
const run = <A, E>(
  client: Layer.Layer<HttpClient.HttpClient>,
  use: (titles: Stream.Stream<string, LookupError>) => Effect.Effect<A, E>,
) =>
  Effect.flatMap(BiblioLookup, (lookup) =>
    use(Stream.map(lookup.byTitleStream("a work"), ({ title }: BiblioRecord) => title ?? "")),
  ).pipe(
    withLayer(
      biblioLookupClientLayer({
        contact: { product: "biblio-tests/0.0", email: "ops@example.org" },
        credentials: { openAlexApiKey: Redacted.make("key") },
      }).pipe(Layer.provide(client)),
    ),
  );

describe("byTitleStream", () => {
  it.effect("follows the cursor to the last page, in order", () =>
    Effect.gen(function* () {
      const { cursors, requests, layer } = openAlex({
        "*": page(["one", "two"], "a+/="),
        "a+/=": page(["three"], "b"),
        b: page([], "c"),
      });
      expect(yield* run(layer, Stream.runCollect)).toEqual(["one", "two", "three"]);
      expect(cursors).toEqual(["*", "a+/=", "b"]);
      expect(Array.map(requests, ({ url }) => url.searchParams.get("search"))).toEqual(
        Array.replicate("a work", 3),
      );
      expect(Array.map(requests, ({ key }) => key)).toEqual(
        Array.replicate(Option.some("Bearer key"), 3),
      );
    }),
  );

  it.effect("stops when there is no next cursor", () =>
    Effect.gen(function* () {
      const { cursors, layer } = openAlex({ "*": page(["one"]) });
      expect(yield* run(layer, Stream.runCollect)).toEqual(["one"]);
      expect(cursors).toEqual(["*"]);
    }),
  );

  it.effect("goes on past a page whose results are all unusable", () =>
    Effect.gen(function* () {
      const { layer } = openAlex({
        "*": { meta: { next_cursor: "a" }, results: [{}, "nonsense"] },
        a: page(["one"]),
      });
      expect(yield* run(layer, Stream.runCollect)).toEqual(["one"]);
    }),
  );

  it.effect.each<readonly [string, Schema.Json]>([
    ["no results", page([])],
    ["an empty answer", {}],
  ])("is empty for %s", ([, answer]) =>
    Effect.gen(function* () {
      const { cursors, layer } = openAlex({ "*": answer });
      expect(yield* run(layer, Stream.runCollect)).toEqual([]);
      expect(cursors).toEqual(["*"]);
    }),
  );

  it.effect("asks for a page only when the stream reaches it", () =>
    Effect.gen(function* () {
      const { cursors, layer } = openAlex({
        "*": page(["one", "two"], "a"),
        a: page(["three", "four"], "b"),
        b: page(["five"]),
      });
      yield* run(layer, (titles) => Stream.runCollect(Stream.take(titles, 2)));
      expect(cursors).toEqual(["*"]);
      yield* run(layer, (titles) => Stream.runCollect(Stream.take(titles, 3)));
      expect(cursors).toEqual(["*", "*", "a"]);
    }),
  );

  it.effect("gives what it had before a page failed, then the failure", () =>
    Effect.gen(function* () {
      const { layer } = openAlex({ "*": page(["one", "two"], "a") });
      const seen: string[] = [];
      const failure = yield* Effect.flip(
        run(
          layer,
          Stream.runForEach((title) => Effect.sync(() => seen.push(title))),
        ),
      );
      expect(seen).toEqual(["one", "two"]);
      expect(failure).toMatchObject({
        source: "openalex",
        reason: { _tag: "Status", status: 401 },
      });
    }),
  );
});
