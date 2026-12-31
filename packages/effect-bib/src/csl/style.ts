/**
 * `CslStyle.fromXml`: a CSL 1.0.2 style document loaded as data, and wired
 * to the render engine's {@link CitationStyle} contract, so `renderReference`,
 * `renderBibliography` and `renderCitations` take it like a built-in style.
 *
 * @module effect-bib/csl/style
 * @since 0.8.0
 */

import { constant } from "effect/Function";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { BiblioRecord } from "../Record.ts";
import { toCslJson } from "../Record.ts";
import { toPlainText } from "../render/rich.ts";
import type { CitationStyle } from "../render/types.ts";
import { type CslInfo, type CslStyleAst, styleFromRoot } from "./ast.ts";
import { enCslLocale } from "./locale-en.ts";
import type { CslLocale } from "./locale.ts";
import { localeFor, processFor, renderAlone, sectionOf } from "./process.ts";
import { sortText } from "./sort.ts";
import { CslXmlError, kid, prop, readXmlRoot } from "./xml.ts";

/**
 * Options for {@link CslStyle.fromXml}.
 *
 * @since 0.8.0
 */
export interface CslStyleOptions {
  /**
   * The locale the style renders in. Defaults to {@link enCslLocale}, whatever
   * the style's `default-locale`; resolve another from locale XML with
   * `CslLocale.resolve`.
   */
  readonly locale?: CslLocale;
}

/**
 * A parsed CSL 1.0.2 style, and the {@link CitationStyle} the render engine
 * takes.
 *
 * @since 0.8.0
 */
export interface CslStyle {
  /** The parsed style document. */
  readonly ast: CslStyleAst;
  /** The style's `<info>`. */
  readonly info: CslInfo;
  /** The locale it renders in, with the style's own terms over it. */
  readonly locale: CslLocale;
  /** The style as the render engine's {@link CitationStyle}. */
  readonly citationStyle: CitationStyle;
}

const categoryOf = ({ class: kind, info }: CslStyleAst): CitationStyle["category"] =>
  kind === "note" ? "note" : info.category === "numeric" ? "numeric" : "author-date";

const makeCitationStyle = (ast: CslStyleAst, locale: CslLocale): CitationStyle => {
  const { id, title } = ast.info;
  const styleId = id === "" ? "csl-style" : id;
  const reference = (record: BiblioRecord) => renderAlone(ast, locale, record);
  return {
    id: styleId,
    title: title === "" ? styleId : title,
    category: categoryOf(ast),
    renderReference: (record) => toPlainText(reference(record)),
    reference,
    sortKey: (record) =>
      Option.match(ast.bibliography, {
        onNone: constant(""),
        onSome: (bibliography) => {
          const section = sectionOf(bibliography, ast, locale);
          const item = toCslJson(record);
          return Array.join(
            Array.map(bibliography.sort, (key) => sortText(key, section, item, {})),
            "\u0000",
          );
        },
      }),
    process: processFor(ast, locale, styleId),
  };
};

/**
 * The CSL style processor.
 *
 * @since 0.8.0
 */
export const CslStyle = {
  /**
   * Parses CSL 1.0.2 style XML (`<style …>`) into a {@link CslStyle}. Fails
   * with {@link CslXmlError} on malformed or non-style XML, and on a dependent
   * style, whose error names the `parent` to load in its place.
   *
   * @example
   * ```ts
   * import * as assert from "node:assert"
   * import * as Effect from "effect/Effect"
   * import { fromCslJson } from "@thomasfosterau/effect-bib/Record"
   * import { renderCitations } from "@thomasfosterau/effect-bib/Render"
   * import { CslStyle } from "@thomasfosterau/effect-bib/Csl"
   *
   * const xml = `<style xmlns="http://purl.org/net/xbiblio/csl" version="1.0" class="in-text">
   *   <info><id>demo</id><title>Demo</title></info>
   *   <macro name="author">
   *     <names variable="author"><name name-as-sort-order="first" initialize-with=". " and="symbol"/></names>
   *   </macro>
   *   <citation><layout prefix="(" suffix=")" delimiter="; ">
   *     <group delimiter=", ">
   *       <names variable="author"><name form="short"/></names>
   *       <date variable="issued"><date-part name="year"/></date>
   *       <group delimiter=" "><label variable="locator" form="short"/><text variable="locator"/></group>
   *     </group>
   *   </layout></citation>
   *   <bibliography><layout suffix=".">
   *     <group delimiter=" ">
   *       <text macro="author"/>
   *       <date variable="issued" prefix="(" suffix=")."><date-part name="year"/></date>
   *       <text variable="title" font-style="italic"/>
   *     </group>
   *   </layout></bibliography>
   * </style>`
   * const { citationStyle } = Effect.runSync(CslStyle.fromXml(xml))
   * const sapiens = fromCslJson({ type: "book", title: "Sapiens", author: [{ family: "Harari", given: "Yuval Noah" }], issued: { "date-parts": [[2015]] } })
   *
   * const { citations, bibliography } = renderCitations(
   *   [{ cites: [{ id: "harari", locator: "12-14" }] }],
   *   [["harari", sapiens]],
   *   { style: citationStyle },
   * )
   * assert.deepStrictEqual(citations.map(({ text }) => text), ["(Harari, 2015, pp. 12–14)"])
   * assert.deepStrictEqual(bibliography.entries.map(({ text }) => text), ["Harari, Y. N. (2015). Sapiens."])
   * ```
   *
   * @since 0.8.0
   */
  fromXml: (xml: string, options: CslStyleOptions = {}): Effect.Effect<CslStyle, CslXmlError> =>
    Effect.flatMap(readXmlRoot(xml, "style"), (root) => {
      const ast = styleFromRoot(root);
      if (ast.info.independentParent !== undefined && Option.isNone(kid(root, "citation"))) {
        return Effect.fail(
          new CslXmlError({
            reason: "dependent-style",
            ...prop("parent", Option.some(ast.info.independentParent)),
          }),
        );
      }
      const locale = localeFor(ast, options.locale ?? enCslLocale);
      return Effect.succeed({
        ast,
        info: ast.info,
        locale,
        citationStyle: makeCitationStyle(ast, locale),
      });
    }),
} as const;
