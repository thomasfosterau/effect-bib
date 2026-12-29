/**
 * @copyright Thomas Foster
 *
 * Narrowing assertion helpers for this package's unit suite.
 *
 * They stand in for the `!` non-null assertion and `Option.getOrThrow` at
 * test call sites: a missing value fails the assertion with a message that
 * names what was expected, instead of surfacing later as a bare `TypeError`
 * on a property access (or an untyped `Option.getOrThrow` throw).
 *
 * @module effect-bib/tests/assert
 */

import * as Option from "effect/Option";
import type { BiblioRecord } from "@thomasfosterau/effect-bib/Record";
import type { ParseOutcome, SkippedEntry, SkipReason } from "@thomasfosterau/effect-bib/Parse";
import { assert, expect } from "vite-plus/test";

/** The value inside a `Some`; fails the test when the Option is `None`. */
export function expectSome<A>(option: Option.Option<A>, what = "a value"): A {
  return Option.match(option, {
    onNone: () => expect.fail(`expected Option.some(${what}), got Option.none()`),
    onSome: (value) => value,
  });
}

/** The value at an array index; fails the test when the index is absent. */
export function expectAt<A>(values: readonly A[], index: number, what = "a value"): A {
  const value = values[index];
  return value === undefined
    ? expect.fail(`expected ${what} at index ${index}, got undefined`)
    : value;
}

/** The outcome of an entry skipped with no position. */
export const skipped = (reason: SkipReason): SkippedEntry => ({
  outcome: "skipped",
  reason,
  position: Option.none(),
});

/** Narrows a {@link ParseOutcome} to its parsed record, failing the test otherwise. */
export function expectParsed(outcome: ParseOutcome): BiblioRecord {
  if (outcome.outcome !== "parsed") {
    assert.fail(`expected a parsed outcome, got skipped (${outcome.reason})`);
  }
  return outcome.record;
}

/** The offset an outcome's entry starts at, 0 when it has no position. */
export const offsetOf = (outcome: ParseOutcome): number =>
  Option.match(outcome.position, { onNone: () => 0, onSome: ({ offset }) => offset });

/** The line an outcome's entry starts on. */
export const lineOf = (outcome: ParseOutcome): Option.Option<number> =>
  Option.map(outcome.position, ({ line }) => line);
