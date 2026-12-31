/**
 * Sorting by a style's keys.
 *
 * @module effect-bib/csl/sort
 * @since 0.9.0
 */

import { constant } from "effect/Function";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as String from "effect/String";
import type { CslJsonItem } from "../Record.ts";
import type { CslSortKey } from "./ast.ts";
import { type CiteContext, type SectionContext, sortMacro, sortVariable } from "./evaluate.ts";

/** Text as it sorts: without case, accents or the punctuation around words. */
const collated = (value: string): string =>
  value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s/-]/gu, "")
    .replace(/[\t\n\r ]{2}/g, "\u0001")
    .trim();

/**
 * An item's text for one key.
 *
 * @since 0.9.0
 */
export const sortText = (
  key: CslSortKey,
  section: SectionContext,
  item: CslJsonItem,
  cite: CiteContext,
): string =>
  key.macro !== undefined
    ? sortMacro(key.macro, key.names, section, item, cite)
    : key.variable !== undefined
      ? sortVariable(key.variable, key.names, section, item, cite)
      : "";

const byValue: Order.Order<string> = (first, second) => {
  const [one, other] = [collated(first), collated(second)];
  return /^-?\d+$/.test(one) && /^-?\d+$/.test(other)
    ? Order.Number(Number(one), Number(other))
    : Order.String(one, other);
};

/** What has no value for a key goes last, whichever way the key sorts. */
const byKey =
  ({ direction }: CslSortKey): Order.Order<string> =>
  (first, second) => {
    if (String.isEmpty(first) || String.isEmpty(second)) {
      return Order.Boolean(String.isEmpty(first), String.isEmpty(second));
    }
    return direction === "descending" ? byValue(second, first) : byValue(first, second);
  };

/**
 * Things in the order of `keys`; those alike keep the order they had.
 *
 * @since 0.9.0
 */
export const sortedBy = <A>(
  all: readonly A[],
  keys: readonly CslSortKey[],
  textOf: (one: A, key: CslSortKey) => string,
): readonly A[] => {
  if (Array.isReadonlyArrayEmpty(keys)) return all;
  const texts = Array.map(all, (one) => ({ one, by: Array.map(keys, (key) => textOf(one, key)) }));
  const order: Order.Order<(typeof texts)[number]> = Order.combineAll(
    Array.map(keys, (key, index) =>
      Order.mapInput(byKey(key), (each: (typeof texts)[number]) =>
        Option.getOrElse(Array.get(each.by, index), constant("")),
      ),
    ),
  );
  return Array.map(Array.sort(texts, order), ({ one }) => one);
};
