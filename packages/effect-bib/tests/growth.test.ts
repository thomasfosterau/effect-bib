/**
 * Readers stay linear on a long run of one character or word: eight times
 * the input must take less than 24 times as long (quadratic time takes 64).
 */

import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { describe, expect } from "vite-plus/test";
import { CitationSyntax } from "@thomasfosterau/effect-bib";
import { parseKindleClippings, parseReadwiseCsv } from "@thomasfosterau/effect-bib/Highlights";
import { parseCsv, parseMedline } from "@thomasfosterau/effect-bib/Parse";
import { parseCff, parseHayagriva } from "@thomasfosterau/effect-bib/Yaml";

const SIZE = 8000;

/** The fastest of three runs of `read`, in milliseconds. */
const fastest = (read: () => readonly object[]) =>
  Effect.map(
    Effect.forEach(
      Array.range(1, 3),
      () =>
        Effect.gen(function* () {
          const start = yield* Clock.currentTimeNanos;

          read();
          return Number((yield* Clock.currentTimeNanos) - start) / 1e6;
        }),
      { concurrency: 1 },
    ),
    (times) => Math.min(...times),
  );

const pandoc = (text: string) => Result.getOrElse(CitationSyntax.pandoc(text), () => []);
const latex = (text: string) => Result.getOrElse(CitationSyntax.latex(text), () => []);

const CASES: ReadonlyArray<readonly [string, (run: string) => readonly object[], string]> = [
  ["CSV authors", (run) => parseCsv(`Title,Author\n"A","Doe,${run}`), " "],
  ["a MEDLINE article id", (run) => parseMedline(`LID - 10.1/x [${run}x`), " "],
  ["a MEDLINE short name", (run) => parseMedline(`AU  - Doe${run}1`), " "],
  ["Readwise authors", (run) => parseReadwiseCsv(`Highlight,Book Author\nx,"${run}x"`), " "],
  ["Kindle authors", (run) => parseKindleClippings(`T (a${run}b)\n- Your Highlight\n\nx`), " "],
  ["a Kindle title", (run) => parseKindleClippings(`T${run}x\n- Your Highlight\n\nx`), " "],
  ...Array.map(
    ["[", "]", "{", "[@a ", "[@a;", "@{a", "@a{", "@a [", "a;", "[{", "@a[p. 3, ", "--"],
    (fill) => [`Pandoc ${fill}`, pandoc, fill] as const,
  ),
  ...Array.map(
    ["\\cite[a]", "\\cite[", "\\cite{a}", "\\cite ", "{", "%"],
    (fill) => [`LaTeX ${fill}`, latex, fill] as const,
  ),
  ["Pandoc closed brackets", (run) => pandoc(`${run}${run.replaceAll("[", "]")}`), "["],
  ["a locator", (run) => pandoc(`[@a, p. ${run}]`), "3, "],
  ["a Kindle date", (run) => parseKindleClippings(`T (a)\n- Your Highlight ${run}\n\nx`), "a"],
  [
    "a CFF digit-run title",
    (run) => parseCff(`cff-version: 1.2.0\ntitle: ${run}x`, { mode: "lenient" }),
    "1",
  ],
  [
    "a Hayagriva digit-run title",
    (run) => parseHayagriva(`doe99:\n  title: ${run}x`, { mode: "lenient" }),
    "1",
  ],
];

describe("reading time grows with the input", () => {
  Array.forEach(CASES, ([name, read, fill]) => {
    it.live(name, () =>
      Effect.gen(function* () {
        const small = yield* fastest(() => read(fill.repeat(SIZE)));
        const large = yield* fastest(() => read(fill.repeat(8 * SIZE)));
        // The floor keeps a very fast small run from inflating the ratio.
        expect(large / Math.max(small, 2)).toBeLessThan(24);
      }),
    );
  });
});
