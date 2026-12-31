/**
 * `CslStyle.fromXml`: a CSL 1.0.2 style document loaded as data and wired
 * to the render engine's {@link CitationStyle} contract — the bibliography
 * layout renders references (plain and rich), the bibliography's sort keys
 * become the `sortKey`, and `info`'s category drives ordering and citation
 * defaults. Disambiguation and in-text citation layouts follow in Phase 2.
 *
 * @module effect-bib/csl/style
 * @since 0.8.0
 */

import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { BiblioRecord } from "../Record.ts";
import type { CitationStyle, RenderContext } from "../render/types.ts";
import { toPlainText } from "../render/rich.ts";
import type { CslInfo, CslSortKey, CslStyleAst } from "./ast.ts";
import { styleFromRoot } from "./ast.ts";
import {
  type CslEvalContext,
  defaultSortKey,
  macroPlainText,
  renderLayout,
  sortVariableText,
} from "./evaluate.ts";
import { enCslLocale, type CslLocale } from "./locale.ts";
import { CslXmlError, readXmlRoot } from "./xml.ts";

/**
 * Options for {@link CslStyle.fromXml}.
 *
 * @since 0.8.0
 */
export interface CslStyleOptions {
  /**
   * The locale the style renders against. Defaults to {@link enCslLocale};
   * resolve another one from locale XML with `CslLocale.resolve`.
   */
  readonly locale?: CslLocale;
}

/**
 * A parsed CSL 1.0.2 style: its AST and resolved locale, and the
 * {@link CitationStyle} the render engine consumes
 * (`renderReference` / `reference` / `sortKey` over the bibliography
 * layout; `info.category` mapped to the engine's three categories).
 *
 * @since 0.8.0
 */
export interface CslStyle {
  /** The parsed style document. */
  readonly ast: CslStyleAst;
  /** The style's `<info>` (id, title, category, `independent-parent`). */
  readonly info: CslInfo;
  /** The locale the style was resolved against. */
  readonly locale: CslLocale;
  /** The style as the render engine's {@link CitationStyle}. */
  readonly citationStyle: CitationStyle;
}

/** A descending sort component as an ascending-comparable string (BMP complement; numerics zero-padded). */
const complement = (value: string): string => {
  const padded = /^\d+$/.test(value) ? value.padStart(12, "0") : value;
  return Array.map(padded.split(""), (ch) => String.fromCharCode(0xffff - ch.charCodeAt(0))).join(
    "",
  );
};

/** One sort key's component of `record`. */
const sortComponent = (key: CslSortKey, record: BiblioRecord, ctx: CslEvalContext): string => {
  const raw =
    key.variable !== undefined
      ? sortVariableText(record, key.variable)
      : key.macro !== undefined
        ? Option.getOrElse(macroPlainText(key.macro, ctx), () => "")
        : "";
  const numeric = /^\d+$/.test(raw) ? raw.padStart(12, "0") : raw;
  return key.direction === "descending" ? complement(numeric) : numeric;
};

/** The style's `sortKey` from its bibliography `cs:sort`, else author / year / title. */
const sortKeyOf = (ast: CslStyleAst, locale: CslLocale): ((record: BiblioRecord) => string) => {
  const keys = ast.bibliography.sort;
  if (keys === undefined || Array.isReadonlyArrayEmpty(keys)) return defaultSortKey;
  return (record) => {
    const ctx: CslEvalContext = { record, locale, macros: ast.macros };
    return Array.map(keys, (key) => sortComponent(key, record, ctx)).join(" ");
  };
};

/** The style's category mapped to the engine's three. */
const categoryOf = (category: string): CitationStyle["category"] =>
  category === "numeric" ? "numeric" : category === "note" ? "note" : "author-date";

/** Builds the engine-facing {@link CitationStyle} from the parsed AST and locale. */
const makeCitationStyle = (ast: CslStyleAst, locale: CslLocale): CitationStyle => {
  const layout = ast.bibliography.layout;
  const reference = (record: BiblioRecord, _ctx: RenderContext) =>
    layout !== undefined ? renderLayout(layout, { record, locale, macros: ast.macros }) : [];
  return {
    id: ast.info.id !== "" ? ast.info.id : "csl-style",
    title: ast.info.title !== "" ? ast.info.title : ast.info.id,
    category: categoryOf(ast.info.category),
    renderReference: (record, ctx) => toPlainText(reference(record, ctx)),
    reference,
    sortKey: sortKeyOf(ast, locale),
  };
};

/**
 * The CSL style processor: {@link CslStyle.fromXml} loads a CSL 1.0.2 style
 * document as data, so consumers choose a style at runtime without the package
 * bundling the styles repository.
 *
 * @since 0.8.0
 */
export const CslStyle = {
  /**
   * Parses CSL 1.0.2 style XML (`<style …>`) into a {@link CslStyle}: the typed
   * AST (`info`, `macro`, `citation` / `bibliography` layouts, sort keys,
   * `independent-parent`) plus the {@link CitationStyle} the render engine
   * consumes. Fails with {@link CslXmlError} on malformed or non-style XML.
   *
   * @example
   * ```ts
   * import * as assert from "node:assert"
   * import * as Effect from "effect/Effect"
   * import { fromCslJson } from "@thomasfosterau/effect-bib/Record"
   * import { renderReference } from "@thomasfosterau/effect-bib/Render"
   * import { CslStyle } from "@thomasfosterau/effect-bib/Csl"
   *
   * const xml = `<style xmlns="http://purl.org/net/xbiblio/csl" version="1.0" class="in-text" default-locale="en-US">
   *   <info id="demo" title="Demo"><category citation-format="author-date"/></info>
   *   <bibliography><layout delimiter=". ">
   *     <names variable="author"><name name-as-sort-order="first" initialize-with=". " sort-separator=", "/><et-al/></names>
   *     <date variable="issued" prefix="(" suffix=")"/>
   *     <text variable="title"/>
   *   </layout></bibliography>
   * </style>`
   * const style = Effect.runSync(CslStyle.fromXml(xml))
   * const record = fromCslJson({ type: "book", title: "Sapiens", author: [{ family: "Harari", given: "Yuval Noah" }], issued: { "date-parts": [[2015]] } })
   * assert.strictEqual(renderReference(record, { style: style.citationStyle }), "Harari, Y. N. (2015). Sapiens")
   * ```
   *
   * @since 0.8.0
   */
  fromXml: (xml: string, options: CslStyleOptions = {}): Effect.Effect<CslStyle, CslXmlError> =>
    Effect.map(readXmlRoot(xml, "style"), (tree) => {
      const ast = styleFromRoot(tree);
      const locale = options.locale ?? enCslLocale;
      return {
        ast,
        info: ast.info,
        locale,
        citationStyle: makeCitationStyle(ast, locale),
      };
    }),
} as const;
