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

import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpClient, type HttpClientError } from "effect/http";
import { MAX_INPUT_LENGTH } from "../parse.ts";
import { sanitiseText } from "../record.ts";
import { LookupFailed, type LookupSource } from "./errors.ts";
import { readBoundedText, withFetchTimeout } from "./fetch-policy.ts";

/** Classifies an HttpClientError as a 404 (→ not found) or a real fault. */
function isNotFound(error: HttpClientError.HttpClientError): boolean {
  return error.reason._tag === "StatusCodeError" && error.reason.response.status === 404;
}

/** One untrusted array element as a string; `None` for anything else. */
const decodeString = Schema.decodeUnknownOption(Schema.String);

/**
 * The first plausible sanitised string from an upstream array, or `None`.
 *
 * @since 0.1.0
 */
export function firstString(values: Option.Option<readonly unknown[]>): Option.Option<string> {
  if (Option.isNone(values)) return Option.none();
  return Arr.findFirst(values.value, (value) => Option.flatMap(decodeString(value), sanitiseText));
}

/** A short human-readable description of an upstream HTTP failure. */
function describeHttpError(error: HttpClientError.HttpClientError): string {
  return error.reason._tag === "StatusCodeError"
    ? `upstream returned HTTP ${error.reason.response.status}`
    : `request failed: ${error.reason._tag}`;
}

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
  ): Effect.Effect<Option.Option<S["Type"]>, LookupFailed, S["DecodingServices"]> =>
    client.get(`${base}${path}`).pipe(
      Effect.flatMap((response) =>
        readBoundedText(response, MAX_INPUT_LENGTH, source).pipe(
          Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(schema))),
          Effect.asSome,
        ),
      ),
      (exchange) => withFetchTimeout(exchange, source),
      Effect.catchTags({
        HttpClientError: (error) =>
          isNotFound(error)
            ? Effect.succeed(Option.none<S["Type"]>())
            : Effect.fail(new LookupFailed({ source, description: describeHttpError(error) })),
        SchemaError: () =>
          Effect.fail(
            new LookupFailed({
              source,
              description: `${source} response did not match the expected shape`,
            }),
          ),
      }),
    );
