/**
 * The render engine.
 *
 * Pure functions from `(records, style, locale)` to formatted strings. The
 * whole surface is deterministic and network-free: styles and locales are
 * typed **data inputs**, sorting uses a stable code-unit comparison (not the
 * environment-dependent `localeCompare`), so the same records + style always
 * yield the same output.
 *
 * Ordering follows the style category: `author-date` styles sort by the
 * style's {@link CitationStyle.sortKey}; `numeric` styles preserve citation
 * (input) order and carry a `"1."`-style label.
 *
 * @copyright Thomas Foster
 * @module effect-bib/render/render
 * @since 0.1.0
 */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import type { BiblioRecord } from "../Record.ts";
import { enLocale } from "./locale.ts";
import { type RichText, text } from "./rich.ts";
import type {
  CitationStyle,
  RenderContext,
  RenderedBibliography,
  RenderedEntry,
  RenderOptions,
} from "./types.ts";

/** Fills in the default locale when the caller omits one. */
function resolveContext(options: RenderOptions): RenderContext {
  return { locale: options.locale ?? enLocale };
}

/**
 * A style's rich reference: its `reference` renderer, or its plain
 * `renderReference` text for a style without one.
 *
 * @since 0.1.0
 */
export function styleReference(
  style: CitationStyle,
  record: BiblioRecord,
  ctx: RenderContext,
): RichText {
  return style.reference !== undefined
    ? style.reference(record, ctx)
    : text(style.renderReference(record, ctx));
}

/**
 * The records in display order: sorted by sort key for `author-date` styles,
 * left in citation order for `numeric`. `Array.sortWith` delegates to
 * `Array.prototype.sort`, which is stable, so sort-key ties keep input order.
 */
function orderRecords(
  records: readonly BiblioRecord[],
  style: CitationStyle,
): readonly BiblioRecord[] {
  if (style.category === "numeric") return records;
  // Author-date and note bibliographies are alphabetical.
  return Array.sortWith(records, style.sortKey, Order.String);
}

/**
 * Renders a single record to a formatted reference string.
 *
 * A pure function of `(record, style, locale)`: `options.locale` defaults to
 * `enLocale`, and the output is the style's plain text (use
 * {@link renderReferenceRich} to keep its italics and links).
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import * as Option from "effect/Option"
 * import { decodeIsbn } from "@thomasfosterau/effect-bib/Identifiers"
 * import { fromCslJson } from "@thomasfosterau/effect-bib/Record"
 * import { apaStyle, renderReference } from "@thomasfosterau/effect-bib/Render"
 *
 * // A proven identifier is a distinct type from the string it came from.
 * assert.strictEqual(Option.getOrNull(decodeIsbn("0-06-231609-5")), "9780062316097")
 *
 * // Any CSL-JSON item decodes, never throwing; the ISBN is checksummed into its branded slot.
 * const record = fromCslJson({ type: "book", title: "Sapiens", ISBN: "9780062316097" })
 *
 * // Rendering is a pure function of (record, style, locale).
 * assert.strictEqual(renderReference(record, { style: apaStyle }), "(n.d.). Sapiens.")
 * ```
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import { fromCslJson } from "@thomasfosterau/effect-bib/Record"
 * import { apaStyle, renderReference, vancouverStyle } from "@thomasfosterau/effect-bib/Render"
 *
 * const article = fromCslJson({
 *   type: "article-journal",
 *   title: "Can loneliness be lethal?",
 *   author: [{ family: "Ray", given: "Oakley" }],
 *   "container-title": "Nature",
 *   volume: "431",
 *   page: "231-232",
 *   issued: { "date-parts": [[2004]] },
 *   DOI: "10.1038/431231a",
 * })
 *
 * assert.strictEqual(
 *   renderReference(article, { style: apaStyle }),
 *   "Ray, O. (2004). Can loneliness be lethal? Nature, 431, 231-232. https://doi.org/10.1038/431231a",
 * )
 * assert.strictEqual(
 *   renderReference(article, { style: vancouverStyle }),
 *   "Ray O. Can loneliness be lethal? Nature. 2004;431:231-232.",
 * )
 * ```
 *
 * @since 0.1.0
 */
export function renderReference(record: BiblioRecord, options: RenderOptions): string {
  return options.style.renderReference(record, resolveContext(options));
}

/**
 * Renders a single record to a formatted reference as rich text: the same
 * reference as {@link renderReference}, with its formatting (italic titles,
 * linked DOIs) kept.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import { fromCslJson } from "@thomasfosterau/effect-bib/Record"
 * import { apaStyle, renderReferenceRich, toHtml } from "@thomasfosterau/effect-bib/Render"
 *
 * const book = fromCslJson({ type: "book", title: "Sapiens", publisher: "Harper", author: [{ family: "Harari", given: "Yuval Noah" }], issued: { "date-parts": [[2015]] } })
 *
 * assert.strictEqual(
 *   toHtml(renderReferenceRich(book, { style: apaStyle })),
 *   "Harari, Y. N. (2015). <i>Sapiens</i>. Harper.",
 * )
 * ```
 *
 * @since 0.1.0
 */
export function renderReferenceRich(record: BiblioRecord, options: RenderOptions): RichText {
  return styleReference(options.style, record, resolveContext(options));
}

/**
 * Renders a bibliography of records to structured {@link RenderedEntry}s in
 * display order — sorted for author-date styles, numbered for numeric.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import { fromCslJson } from "@thomasfosterau/effect-bib/Record"
 * import { apaStyle, bibliographyToText, renderBibliography, vancouverStyle } from "@thomasfosterau/effect-bib/Render"
 *
 * const book = fromCslJson({ type: "book", title: "Sapiens", publisher: "Harper", author: [{ family: "Harari", given: "Yuval Noah" }], issued: { "date-parts": [[2015]] } })
 * const article = fromCslJson({ type: "article-journal", title: "Can loneliness be lethal?", author: [{ family: "Ray", given: "Oakley" }], "container-title": "Nature", volume: "431", page: "231-232", issued: { "date-parts": [[2004]] } })
 *
 * // Author-date styles sort by author / year / title and carry no label.
 * assert.strictEqual(
 *   bibliographyToText(renderBibliography([article, book], { style: apaStyle })),
 *   "Harari, Y. N. (2015). Sapiens. Harper.\nRay, O. (2004). Can loneliness be lethal? Nature, 431, 231-232.",
 * )
 *
 * // Numeric styles keep citation order and number each entry.
 * assert.strictEqual(
 *   bibliographyToText(renderBibliography([article, book], { style: vancouverStyle })),
 *   "1. Ray O. Can loneliness be lethal? Nature. 2004;431:231-232.\n2. Harari YN. Sapiens. Harper; 2015.",
 * )
 * ```
 *
 * @since 0.1.0
 */
export function renderBibliography(
  records: readonly BiblioRecord[],
  options: RenderOptions,
): RenderedBibliography {
  const ctx = resolveContext(options);
  const { style } = options;
  if (style.process !== undefined) {
    const entries = Array.map(records, (record, index) => [`${index}`, record] as const);
    const { bibliography } = style.process([], entries, { nocite: "*" });
    return {
      style: style.id,
      entries: Array.map(bibliography.entries, (entry) => ({ ...entry, id: Option.none() })),
    };
  }
  const ordered = orderRecords(records, style);
  const entries: RenderedEntry[] = ordered.map((record, index) => {
    const rich = styleReference(style, record, ctx);
    return {
      index: index + 1,
      label: style.category === "numeric" ? Option.some(`${index + 1}.`) : Option.none(),
      text: style.renderReference(record, ctx),
      rich,
      id: Option.none(),
    };
  });
  return { style: style.id, entries };
}

/**
 * Flattens a {@link RenderedBibliography} to a display string — one entry per
 * line, numeric labels prefixed. Handy for plain-text export and snapshots.
 *
 * @since 0.1.0
 */
export function bibliographyToText(bibliography: RenderedBibliography): string {
  return bibliography.entries
    .map((entry) =>
      Option.isSome(entry.label) ? `${entry.label.value} ${entry.text}` : entry.text,
    )
    .join("\n");
}
