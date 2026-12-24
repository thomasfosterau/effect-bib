/**
 * Citations as writers type them: Pandoc Markdown's `[@doe99, p. 33]` and
 * LaTeX's `\parencite[33]{doe99}`, read into the clusters `renderCitations`
 * takes.
 *
 * @module effect-bib/CitationSyntax
 * @since 0.5.0
 */

import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { readLatex } from "./citation/latex.ts";
import { readPandoc } from "./citation/pandoc.ts";
import { MAX_INPUT_LENGTH } from "./read/shared.ts";
import type { CitationCluster } from "./render/citations.ts";

/**
 * One citation found in a text, and the source it was read from.
 *
 * @since 0.5.0
 */
export interface CitationOccurrence {
  /** The citation, ready for `renderCitations`. */
  readonly cluster: CitationCluster;
  /** Where it is: `text.slice(start, end)` is the whole citation. */
  readonly span: { readonly start: number; readonly end: number };
}

/**
 * A text whose citations could not be read. `too-large` is a text over
 * `MAX_INPUT_LENGTH`; `malformed` a LaTeX citation command with a missing key
 * or an unclosed argument, at `offset`.
 *
 * @since 0.5.0
 */
export class CitationSyntaxError extends Schema.TaggedError<
  CitationSyntaxError,
  { readonly brand: unique symbol }
>()("CitationSyntaxError", {
  reason: Schema.Literals(["too-large", "malformed"]),
  offset: Schema.Int,
}) {}

/** Refuses a text over the cap, which every reader of untrusted text shares. */
const withinCap = (text: string): Result.Result<string, CitationSyntaxError> =>
  text.length > MAX_INPUT_LENGTH
    ? Result.fail(new CitationSyntaxError({ reason: "too-large", offset: MAX_INPUT_LENGTH }))
    : Result.succeed(text);

/**
 * Finds every citation in Pandoc Markdown, in order.
 *
 * Reads bracketed clusters (`[see @doe99, pp. 33-35; -@smith04]`), citations
 * in the text (`@doe99`, `@doe99 [p. 33]`), keys in braces
 * (`@{https://example.com}`) and locators in braces (`[@doe99{ii, A}]`), as
 * the Pandoc manual describes them. An `@` inside a word, such as an email
 * address, or after a backslash is text. A bracket with an item that has no
 * key is text too, but citations inside it still count.
 *
 * The text is not read as Markdown, so leave out code and raw blocks first.
 * Prefixes and suffixes keep their Markdown source.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import * as Result from "effect/Result"
 * import { CitationSyntax } from "@thomasfosterau/effect-bib"
 *
 * const text = "Frogs sing [see @doe99, pp. 33-35 and *passim*; @smith04]."
 * const [found] = Result.getOrThrow(CitationSyntax.pandoc(text))
 * assert.deepStrictEqual(found?.cluster, {
 *   cites: [
 *     { id: "doe99", prefix: "see", label: "page", locator: "33-35", suffix: "and *passim*" },
 *     { id: "smith04" },
 *   ],
 * })
 * assert.strictEqual(
 *   text.slice(found.span.start, found.span.end),
 *   "[see @doe99, pp. 33-35 and *passim*; @smith04]",
 * )
 * ```
 *
 * @since 0.5.0
 */
export const pandoc = (
  text: string,
): Result.Result<ReadonlyArray<CitationOccurrence>, CitationSyntaxError> =>
  Result.map(withinCap(text), readPandoc);

/**
 * Finds every citation command in LaTeX, in order.
 *
 * Reads `\cite`, `\parencite`, `\autocite`, `\footcite`, `\textcite`,
 * natbib's `\citep` and `\citet`, and their capitalised forms, each with up to
 * two notes and any number of keys. `\textcite` and `\citet` give
 * `author-in-text` cites, and a starred BibLaTeX command `suppress-author`.
 * One note is the postnote, two are the prenote and postnote; the postnote's
 * locator is split off, and the rest is the suffix.
 *
 * Comments are skipped, but verbatim text is not.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import * as Result from "effect/Result"
 * import { CitationSyntax } from "@thomasfosterau/effect-bib"
 *
 * const [found] = Result.getOrThrow(CitationSyntax.latex("\\parencite[see][33]{doe99}"))
 * assert.deepStrictEqual(found?.cluster, {
 *   cites: [{ id: "doe99", prefix: "see", label: "page", locator: "33" }],
 * })
 * ```
 *
 * @since 0.5.0
 */
export const latex = (
  text: string,
): Result.Result<ReadonlyArray<CitationOccurrence>, CitationSyntaxError> =>
  Result.flatMap(withinCap(text), (source) =>
    Result.mapError(
      readLatex(source),
      (offset) => new CitationSyntaxError({ reason: "malformed", offset }),
    ),
  );
