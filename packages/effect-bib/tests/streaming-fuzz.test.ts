/**
 * The stream against the whole-file parse on seeded mutations of valid
 * files, each cut into chunks at pseudo-random points: malformed input must
 * give the same outcomes and positions both ways.
 */

import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Stream from "effect/Stream";
import { describe, expect } from "vite-plus/test";
import {
  type ImportFormat,
  parseBibliographicFile,
  type ParseOutcome,
} from "@thomasfosterau/effect-bib/Parse";
import { parseBibliographicStream } from "@thomasfosterau/effect-bib/Streaming";
import { failingSeeds } from "./fuzz.ts";
import { offsetOf } from "./assert.ts";

const FILES: ReadonlyArray<readonly [ImportFormat, Array.NonEmptyReadonlyArray<string>]> = [
  [
    "bibtex",
    [
      '% Written by me@example.org\n@string{j = "Jour", k = {K} # j}\n@comment{old @misc{o, title = {O}}}\n@preamble{"\\newcommand{\\x}{y}, z"}\n@article{c, author = {von Neumann, John}, title = {A \\{ {B}ook}, journal = j # " x", year = 2001, crossref = p}\n@book(p, title = "Q", publisher = k, xdata = {z, w})\n@xdata{z, location = {L}}\n',
    ],
  ],
  [
    "ris",
    [
      "Provider: x\r\nTY  - JOUR\r\nTI  - Sapiens\r\nAU  - Doe, J\r\nER  - \r\n\r\nTY  - BOOK\nT1  - z\nAB  - x\n y\nER  - \nTY  - BOOK\rT1  - q\rER  -",
    ],
  ],
  [
    "medline",
    [
      "PMID- 123\nTI  - A title\n      cont\nFAU - Doe, J\n\nPMID- 4\r\nTI  - b\r\n \r\nPMID- 5\rTI  - c\r\rPMID- 6\n",
    ],
  ],
  ["refer", ["%0 Book\n%A Doe, J\n%T Title\n\n\n%0 X\r\n%T y\r\n\r\n%T z\r\t\r%T w"]],
  ["csv", ['\nTitle,Author\n"A ""b"", c","Doe,\nJ"\r\nx,y\r\r"z\rz",\n \nw,"v']],
];

/** `text` cut after about every `size`-th character, unevenly. */
const cut = (text: string, size: number): Stream.Stream<string> =>
  Stream.fromIterable(
    Array.unfold(0, (at) =>
      at < text.length
        ? Option.some([
            text.slice(at, at + 1 + ((at * 7) % size)),
            at + 1 + ((at * 7) % size),
          ] as const)
        : Option.none(),
    ),
  );

/** A child waits for its parent, so the stream may emit it out of document order. */
const inOrder = (outcomes: readonly ParseOutcome[]): readonly ParseOutcome[] =>
  Array.sortWith(outcomes, offsetOf, Order.Number);

describe("mutated files streamed in pieces", () => {
  it.effect.each(FILES)("%s", ([format, samples]) =>
    Effect.gen(function* () {
      const failing = yield* failingSeeds(samples, (text) => {
        const whole = parseBibliographicFile(text, format, { mode: "lenient" });
        return Effect.map(
          Effect.forEach(
            [1, 40, text.length + 1],
            (size) =>
              Stream.runCollect(
                parseBibliographicStream(cut(text, size), format, { mode: "lenient" }),
              ),
            { concurrency: 1 },
          ),
          Array.every((streamed) => Equal.equals(inOrder(streamed), whole)),
        );
      });
      expect(failing).toEqual([]);
    }),
  );
});
