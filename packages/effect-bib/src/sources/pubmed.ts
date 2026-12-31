/**
 * PubMed by PMID, through NCBI's E-utilities, in the MEDLINE format that
 * {@link parseMedline} reads, and the PMC ID Converter, which gives a
 * PMCID's PMID or DOI.
 *
 * @copyright Thomas Foster
 * @module effect-bib/sources/pubmed
 * @since 0.6.0
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { HttpClient, HttpClientRequest } from "effect/http";
import { decodeDoi, decodePmid, type Doi, type Pmcid, type Pmid } from "../Identifiers.ts";
import { parseMedline } from "../read/medline.ts";
import { type BiblioRecord } from "../Record.ts";
import { type Found, recordResolver, type RecordResolver } from "./batching.ts";
import { type LookupContact } from "./contact.ts";
import { EUTILS_BASE, IDCONV_BASE } from "./endpoints.ts";
import { type LookupFailed } from "./errors.ts";
import { jsonGet, textGet } from "./http.ts";

/** The most PMIDs in one request; NCBI asks for a POST past "about 200". */
const MAX_BATCH = 200;

/** A request's parameters with those NCBI asks every caller for, which may hold no spaces. */
const paramsFrom = ({ product, email }: LookupContact, own: Record<string, string>) => {
  const params = new URLSearchParams({ ...own, tool: product.trim().replace(/\s+/g, "-") });
  if (String.isNonEmpty(email.trim())) params.set("email", email.trim());
  return params;
};

/** The parsed records of a MEDLINE response, by PMID. */
const readRecords = (text: string): Found<Pmid> =>
  HashMap.fromIterable(
    Array.flatMap(parseMedline(text), (outcome) => {
      if (outcome.outcome !== "parsed" || outcome.record.identifiers.pmid === undefined) return [];
      const pmid = outcome.record.identifiers.pmid;
      const record: BiblioRecord = {
        ...outcome.record,
        provenance: {
          source: "medline",
          retrievedBy: { identifierType: "pmid", identifier: pmid, endpoint: EUTILS_BASE },
        },
      };
      return [[pmid, record] as const];
    }),
  );

/**
 * Resolves PMIDs against PubMed. One it does not return is not found. NCBI
 * takes its API key only as a query parameter.
 *
 * @since 0.6.0
 */
export const pubMedResolver = (
  client: HttpClient.HttpClient,
  contact: LookupContact,
  apiKey: Option.Option<Redacted.Redacted>,
): RecordResolver<Pmid> => {
  const plain = HttpClient.mapRequest(client, HttpClientRequest.accept("text/plain"));
  const many = Effect.fn("lookupPubMedByPmids")(function* (pmids: readonly Pmid[]) {
    const params = paramsFrom(contact, {
      db: "pubmed",
      id: pmids.join(","),
      rettype: "medline",
      retmode: "text",
    });
    if (Option.isSome(apiKey)) params.set("api_key", Redacted.value(apiKey.value));
    const kind = pmids.length === 1 ? "single" : "list";
    const url = `${EUTILS_BASE}/efetch.fcgi?${params.toString()}`;
    const text = yield* textGet(plain, url, "pubmed", kind);

    return Option.isSome(text) ? readRecords(text.value) : HashMap.empty<Pmid, BiblioRecord>();
  });
  return recordResolver({
    groups: Array.chunksOf(MAX_BATCH),
    one: (pmid) => Effect.map(many([pmid]), HashMap.get(pmid)),
    many,
    missing: () => Effect.succeedNone,
  });
};

/** The PMC ID Converter's response; an id it cannot convert has neither identifier. */
const IdConversion = Schema.Struct({
  records: Schema.optional(
    Schema.Array(
      Schema.Struct({
        pmid: Schema.optional(Schema.Unknown),
        doi: Schema.optional(Schema.Unknown),
      }),
    ),
  ),
});

/** The converter sends a PMID as a number in JSON and as text elsewhere. */
const decodeIdText = Schema.decodeUnknownOption(Schema.Union([Schema.String, Schema.Finite]));

/**
 * The identifiers the PMC ID Converter gives for a {@link Pmcid}; both are
 * absent when it knows neither.
 *
 * @since 0.6.0
 */
export const convertPmcid: (
  client: HttpClient.HttpClient,
  pmcid: Pmcid,
  contact: LookupContact,
) => Effect.Effect<
  { readonly pmid: Option.Option<Pmid>; readonly doi: Option.Option<Doi> },
  LookupFailed
> = Effect.fn("convertPmcid")(function* (
  client: HttpClient.HttpClient,
  pmcid: Pmcid,
  contact: LookupContact,
) {
  const params = paramsFrom(contact, {
    ids: pmcid,
    idtype: "pmcid",
    format: "json",
  });
  const get = jsonGet(client, IDCONV_BASE, "pubmed");
  const response = yield* get(`/?${params.toString()}`, IdConversion);

  const record = Option.flatMap(response, ({ records = [] }) => Array.head(records));
  const read = <A>(
    field: "pmid" | "doi",
    decode: (text: string) => Option.Option<A>,
  ): Option.Option<A> =>
    record.pipe(
      Option.flatMap((ids) => decodeIdText(ids[field])),
      Option.flatMap((id) => decode(globalThis.String(id))),
    );
  return { pmid: read("pmid", decodePmid), doi: read("doi", decodeDoi) };
});
