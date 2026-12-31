/**
 * Where each cite falls among the ones before it.
 *
 * @module effect-bib/render/positions
 * @since 0.9.0
 */

import * as Array from "effect/Array";
import * as MutableHashSet from "effect/MutableHashSet";
import * as Option from "effect/Option";
import * as String from "effect/String";
import type { CitationCluster, Cite, CitePosition } from "./types.ts";

/** What position tracking remembers: the cite just made, and the size of the cluster it ended. */
interface PositionState {
  previous: Option.Option<Cite>;
  previousClusterSize: number;
}

/**
 * The positions of every cite in every cluster, per CSL 1.0.2.
 *
 * @since 0.9.0
 */
export function citePositions(clusters: readonly CitationCluster[]): CitePosition[][] {
  const seen = MutableHashSet.empty<string>();
  const state: PositionState = {
    previous: Option.none(),
    previousClusterSize: 0,
  };
  return clusters.map((cluster) => {
    const positions = cluster.cites.map((cite, index): CitePosition => {
      const position = positionOf(
        cite,
        index === 0 ? state.previousClusterSize : 1,
        state.previous,
        seen,
      );
      MutableHashSet.add(seen, cite.id);
      state.previous = Option.some(cite);
      return position;
    });
    state.previousClusterSize = cluster.cites.length;
    if (Array.isReadonlyArrayEmpty(cluster.cites)) state.previous = Option.none();
    return positions;
  });
}

/**
 * One cite's position. It is `ibid` when the cite just before (in this
 * cluster, or alone in the cluster before) cites the same source: plain
 * `ibid` when their locators match, `ibid-with-locator` when this one adds
 * or changes a locator, and `subsequent` when only the earlier one had a
 * locator.
 */
function positionOf(
  cite: Cite,
  precedingCount: number,
  previous: Option.Option<Cite>,
  seen: MutableHashSet.MutableHashSet<string>,
): CitePosition {
  if (!MutableHashSet.has(seen, cite.id)) return "first";
  const before = Option.filter(previous, (prior) => prior.id === cite.id && precedingCount === 1);
  if (Option.isNone(before)) return "subsequent";
  const locator = (cite.locator ?? "").trim();
  const priorLocator = (before.value.locator ?? "").trim();
  const isSameLabel = (cite.label ?? "page") === (before.value.label ?? "page");
  if (locator === priorLocator && (isSameLabel || String.isEmpty(locator))) return "ibid";
  return String.isEmpty(locator) ? "subsequent" : "ibid-with-locator";
}

/**
 * Ids in first-appearance order, each once.
 *
 * @since 0.9.0
 */
export function uniqueInOrder(ids: Iterable<string>): string[] {
  const seen = MutableHashSet.empty<string>();
  return Array.filter(Array.fromIterable(ids), (id) => {
    if (MutableHashSet.has(seen, id)) return false;
    MutableHashSet.add(seen, id);
    return true;
  });
}
