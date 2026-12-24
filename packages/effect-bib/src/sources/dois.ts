/**
 * DOI lookups that share requests: those made at the same moment are asked
 * for together, up to a hundred at a time.
 *
 * @copyright Thomas Foster
 * @module effect-bib/sources/dois
 * @since 0.6.0
 */

import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { type HttpClient } from "effect/http";
import { decodeDoi, type Doi } from "../identifiers.ts";
import { type BiblioRecord } from "../record.ts";
import { type Found, recordResolver, type RecordResolver } from "./batching.ts";
import { type LookupContact } from "./contact.ts";
import { CrossrefResponse, lookupCrossrefByDoi, normaliseCrossrefRecord } from "./crossref.ts";
import { CROSSREF_BASE, OPENALEX_BASE } from "./endpoints.ts";
import { type LookupFailed } from "./errors.ts";
import { jsonGet } from "./http.ts";
import {
  lookupOpenAlexByDoi,
  normaliseOpenAlexRecord,
  OpenAlexSearchResponse,
  OpenAlexWork,
} from "./openalex.ts";

/** The most DOIs in one request: OpenAlex takes 100 values in a filter and returns 100 works a page. */
const MAX_BATCH = 100;

/** The most encoded characters of DOIs in one request, well inside OpenAlex's 8,190-byte URLs. */
const MAX_BATCH_LENGTH = 6_000;

/** Whether a DOI can sit in a filter, where `,` and `|` separate values and cannot be escaped. */
const fitsFilter = (doi: Doi): boolean => !/[,|]/.test(doi);

/** Halves a group until its DOIs fit in one URL. */
const splitByLength = (dois: readonly Doi[]): ReadonlyArray<readonly Doi[]> => {
  if (dois.length < 2 || encodeURIComponent(dois.join(",doi:")).length <= MAX_BATCH_LENGTH)
    return [dois];
  const [left, right] = Arr.splitAt(dois, Math.ceil(dois.length / 2));
  return [...splitByLength(left), ...splitByLength(right)];
};

/** The requests to make for some DOIs, each a group to ask for together. */
const groupsOf = (dois: readonly Doi[]): ReadonlyArray<readonly Doi[]> => [
  ...Arr.map(
    Arr.filter(dois, (doi) => !fitsFilter(doi)),
    (doi) => [doi],
  ),
  ...Arr.flatMap(Arr.chunksOf(Arr.filter(dois, fitsFilter), MAX_BATCH), splitByLength),
];

/** Records by the DOI each carries; the first wins, as the service ranks them. */
const byOwnDoi = (records: readonly BiblioRecord[]): Found<Doi> =>
  HashMap.fromIterable(
    Arr.flatMap(Arr.reverse(records), (record) =>
      record.identifiers.doi === undefined ? [] : [[record.identifiers.doi, record] as const],
    ),
  );

const decodeOpenAlexWork = Schema.decodeUnknownOption(OpenAlexWork);

/** The OpenAlex work fields the normaliser reads; the rest of a work is long. */
const OPENALEX_FIELDS =
  "doi,title,display_name,type,publication_year,primary_location,biblio,authorships";

/**
 * Resolves DOIs against OpenAlex. A DOI it does not return is not found.
 *
 * @since 0.6.0
 */
export const openAlexDoiResolver = (
  client: HttpClient.HttpClient,
  contact: LookupContact,
): RecordResolver<Doi> =>
  recordResolver({
    groups: groupsOf,
    one: (doi) => lookupOpenAlexByDoi(client, doi, contact),
    many: Effect.fn("lookupOpenAlexByDois")(function* (dois: readonly Doi[]) {
      const params = new URLSearchParams({
        filter: `doi:${dois.join("|")}`,
        per_page: String(MAX_BATCH),
        select: OPENALEX_FIELDS,
        mailto: contact.email,
      });
      const get = jsonGet(client, OPENALEX_BASE, "openalex");
      const response = yield* get(`/works?${params.toString()}`, OpenAlexSearchResponse, "list");
      const items = Option.isSome(response) ? (response.value.results ?? []) : [];
      return byOwnDoi(
        Arr.getSomes(
          Arr.map(items, (item) =>
            Option.flatMap(decodeOpenAlexWork(item), normaliseOpenAlexRecord),
          ),
        ),
      );
    }),
    missing: () => Effect.succeedNone,
  });

/** The Crossref work fields the normaliser reads; the rest includes whole reference lists. */
const CROSSREF_FIELDS =
  "DOI,type,title,container-title,publisher,volume,issue,page,ISSN,author,published,issued";

const decodeString = Schema.decodeUnknownOption(Schema.String);

/** The `GET /works` envelope. */
const CrossrefList = Schema.Struct({
  message: Schema.optional(Schema.Struct({ items: Schema.optional(Schema.Array(Schema.Unknown)) })),
});

const decodeCrossrefResponse = Schema.decodeUnknownOption(CrossrefResponse);

/** One Crossref result as a record; none when it has no DOI or title. */
const recordOfOwnDoi = (response: CrossrefResponse): Option.Option<BiblioRecord> =>
  decodeString(response.message?.DOI).pipe(
    Option.flatMap(decodeDoi),
    Option.flatMap((doi) => normaliseCrossrefRecord(response, doi)),
  );

/** Whether a failure is about the list request itself, so that asking for each DOI may still work. */
const isListFault = ({ reason }: LookupFailed): boolean =>
  Match.value(reason).pipe(
    Match.tag("Status", ({ status }) => Arr.contains([400, 413, 414], status)),
    Match.tag("UnexpectedBody", "TooLarge", () => true),
    Match.orElse(() => false),
  );

/**
 * Resolves DOIs against Crossref. One a list request does not return is
 * asked for by itself, because only that follows a DOI replaced by another.
 *
 * @since 0.6.0
 */
export const crossrefDoiResolver = (client: HttpClient.HttpClient): RecordResolver<Doi> => {
  const one = (doi: Doi) => lookupCrossrefByDoi(client, doi);
  return recordResolver({
    groups: groupsOf,
    one,
    many: Effect.fn("lookupCrossrefByDois")(
      function* (dois: readonly Doi[]) {
        const params = new URLSearchParams({
          filter: Arr.map(dois, (doi) => `doi:${doi}`).join(","),
          rows: String(MAX_BATCH),
          select: CROSSREF_FIELDS,
        });
        const get = jsonGet(client, CROSSREF_BASE, "crossref");
        const response = yield* get(`/works?${params.toString()}`, CrossrefList, "list");
        const items = Option.isSome(response) ? (response.value.message?.items ?? []) : [];
        return byOwnDoi(
          Arr.getSomes(
            Arr.map(items, (message) =>
              Option.flatMap(decodeCrossrefResponse({ message }), recordOfOwnDoi),
            ),
          ),
        );
      },
      Effect.catchIf(isListFault, () => Effect.succeed<Found<Doi>>(HashMap.empty())),
    ),
    missing: one,
  });
};
