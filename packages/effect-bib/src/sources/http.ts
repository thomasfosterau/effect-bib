/**
 * Shared HTTP plumbing for the {@link BiblioLookup} source clients — a JSON
 * GET helper bound to a base URL and a source name, decoding through a
 * caller-supplied lenient schema and mapping the 404 → `Option.none()` /
 * typed-{@link LookupFailed} discipline every source shares. Also carries
 * {@link firstString}, the "first plausible sanitised string from an upstream
 * array" helper OpenLibrary and Crossref both need for their `publishers` /
 * `container-title` style fields.
 *
 * @copyright Thomas Foster
 * @module effect-bib/sources/http
 * @since 0.1.0
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpClient, type HttpClientError, type HttpClientResponse } from "effect/http";
import { MAX_INPUT_LENGTH } from "../read/shared.ts";
import { sanitiseText } from "../Record.ts";
import {
  LookupFailed,
  type LookupSource,
  TransportReason,
  UnexpectedBodyReason,
} from "./errors.ts";
import { failWithStatus, observeRateLimit, type RequestKind, runExchange } from "./exchange.ts";
import { readBoundedText } from "./fetch-policy.ts";

/** One untrusted array element as a string; `None` for anything else. */
const decodeString = Schema.decodeUnknownOption(Schema.String);

/**
 * The first plausible sanitised string from an upstream array, or `None`.
 *
 * @since 0.1.0
 */
export function firstString(values: Option.Option<readonly unknown[]>): Option.Option<string> {
  if (Option.isNone(values)) return Option.none();
  return Array.findFirst(values.value, (value) =>
    Option.flatMap(decodeString(value), sanitiseText),
  );
}

/** Reads the rate limit an answer states, whatever its status. */
const observing =
  (source: LookupSource, kind: RequestKind) =>
  <R>(
    exchange: Effect.Effect<
      HttpClientResponse.HttpClientResponse,
      HttpClientError.HttpClientError,
      R
    >,
  ) =>
    exchange.pipe(
      Effect.tap((response) => observeRateLimit(response, source, kind)),
      Effect.tapError(({ response }) =>
        response === undefined ? Effect.void : observeRateLimit(response, source, kind),
      ),
    );

/** A 404 is `None`; any other error status or transport fault a {@link LookupFailed}. */
const onHttpError = (
  { reason }: HttpClientError.HttpClientError,
  source: LookupSource,
): Effect.Effect<Option.Option<never>, LookupFailed> =>
  Match.value(reason).pipe(
    Match.tag("StatusCodeError", ({ response }) =>
      response.status === 404 ? Effect.succeedNone : failWithStatus(response, source),
    ),
    Match.orElse(({ _tag }) =>
      Effect.fail(
        new LookupFailed({
          source,
          reason: new TransportReason(),
          description: `request failed: ${_tag}`,
        }),
      ),
    ),
  );

/** GETs a bounded body and reads it with `decode`, as one exchange under the policy in force. */
const boundedGet = <A, R>(
  client: HttpClient.HttpClient,
  url: string,
  source: LookupSource,
  kind: RequestKind,
  decode: (text: string) => Effect.Effect<A, Schema.SchemaError, R>,
): Effect.Effect<Option.Option<A>, LookupFailed, R> =>
  client.get(url).pipe(
    observing(source, kind),
    Effect.flatMap((response) =>
      readBoundedText(response, MAX_INPUT_LENGTH, source).pipe(
        Effect.flatMap(decode),
        Effect.asSome,
      ),
    ),
    Effect.catchTags({
      HttpClientError: (error) => onHttpError(error, source),
      SchemaError: () =>
        Effect.fail(
          new LookupFailed({
            source,
            reason: new UnexpectedBodyReason(),
            description: `${source} response did not match the expected shape`,
          }),
        ),
    }),
    (exchange) => runExchange(exchange, source, kind),
  );

/**
 * Builds a JSON GET helper bound to a base URL and a source name. Reads at
 * most `MAX_INPUT_LENGTH` bytes within the shared ten-second timeout, then
 * decodes the body through `schema`, mapping 404 → `Option.none()` and every
 * other failure → a {@link LookupFailed} on the typed channel. Shared by every
 * source client so the untrusted-response discipline lives in one place.
 * Descriptions contain only fixed reason tags, statuses and source names:
 * never request URLs, contact parameters, credentials or upstream body text.
 *
 * @since 0.1.0
 */
export const jsonGet =
  (client: HttpClient.HttpClient, base: string, source: LookupSource) =>
  <S extends Schema.Top>(
    path: string,
    schema: S,
    kind: RequestKind = "single",
  ): Effect.Effect<Option.Option<S["Type"]>, LookupFailed, S["DecodingServices"]> =>
    boundedGet(
      client,
      `${base}${path}`,
      source,
      kind,
      Schema.decodeEffect(Schema.fromJsonString(schema)),
    );

/** Text that is not markup or JSON, which a text service sends only to report a fault. */
const PlainText = Schema.String.check(Schema.isPattern(/^(?!\s*[<{])/));

/**
 * GETs a plain-text body, with the bounds and failures of {@link jsonGet}.
 *
 * @since 0.6.0
 */
export const textGet = (
  client: HttpClient.HttpClient,
  url: string,
  source: LookupSource,
  kind: RequestKind,
): Effect.Effect<Option.Option<string>, LookupFailed> =>
  boundedGet(client, url, source, kind, Schema.decodeEffect(PlainText));
