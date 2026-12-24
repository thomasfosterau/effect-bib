/**
 * The request limits Crossref, OpenAlex and NCBI publish, as read on 24 December
 * 2026. `docs/lookup.md` lists them with their sources; change both together.
 *
 * @copyright Thomas Foster
 * @module effect-bib/sources/published-limits
 * @since 0.6.0
 */

import { type LookupSource } from "./errors.ts";
import { type PublishedLimit } from "./exchange.ts";

const perSecond = (requests: number) => ({ requests, interval: "1 second" }) as const;

/** Crossref's pool for callers who give a contact address. */
const CROSSREF_POLITE: PublishedLimit = {
  concurrency: 3,
  rate: perSecond(10),
  listRate: perSecond(3),
  followsHeaders: true,
};

/** Crossref's pool for everyone else. */
const CROSSREF_PUBLIC: PublishedLimit = {
  concurrency: 1,
  rate: perSecond(5),
  listRate: perSecond(1),
  followsHeaders: true,
};

/**
 * The published limits that apply to a caller; a source left out publishes none we apply.
 *
 * @since 0.6.0
 */
export const publishedLimits = (caller: {
  readonly hasEmail: boolean;
  readonly hasOpenAlexKey: boolean;
  readonly hasNcbiKey: boolean;
}): Partial<Record<LookupSource, PublishedLimit>> => ({
  crossref: caller.hasEmail ? CROSSREF_POLITE : CROSSREF_PUBLIC,
  openalex: { rate: perSecond(caller.hasOpenAlexKey ? 30 : 10) },
  pubmed: { rate: perSecond(caller.hasNcbiKey ? 10 : 3) },
});
