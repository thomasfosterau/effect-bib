/**
 * What a style's nodes and a locale's date parts have in common: affixes,
 * formatting and text case.
 *
 * @module effect-bib/csl/shared
 * @since 0.9.0
 */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { attrTrimmed, prop, rawAttr, type XmlTree } from "./xml.ts";

/**
 * A CSL `text-case`.
 *
 * @since 0.8.0
 */
export const CslTextCase = Schema.Literals([
  "lowercase",
  "uppercase",
  "capitalize-first",
  "capitalize-all",
  "sentence",
  "title",
]);

/**
 * A CSL `text-case`.
 *
 * @since 0.8.0
 */
export type CslTextCase = typeof CslTextCase.Type;

/**
 * Text before and after a node, outside its formatting, when it renders
 * anything.
 *
 * @since 0.8.0
 */
export interface CslAffixes {
  readonly prefix?: string;
  readonly suffix?: string;
}

/**
 * How a node's text is formatted.
 *
 * @since 0.9.0
 */
export interface CslFormatting {
  readonly fontStyle?: "normal" | "italic" | "oblique";
  readonly fontVariant?: "normal" | "small-caps";
  readonly fontWeight?: "normal" | "bold" | "light";
  readonly verticalAlign?: "baseline" | "sup" | "sub";
}

/**
 * An attribute narrowed to one of `values`.
 *
 * @since 0.9.0
 */
export const enumAttr = <const A extends string>(
  tree: XmlTree,
  name: string,
  values: readonly A[],
): Option.Option<A> =>
  Option.flatMap(attrTrimmed(tree, name), (value) =>
    Array.findFirst(values, (candidate) => candidate === value),
  );

/**
 * A boolean attribute; anything but `true` is false.
 *
 * @since 0.9.0
 */
export const boolAttr = (tree: XmlTree, name: string): Option.Option<boolean> =>
  Option.map(attrTrimmed(tree, name), (value) => value === "true");

/**
 * An element's `prefix` and `suffix`, which may be empty to override a locale's.
 *
 * @since 0.9.0
 */
export const affixesOf = (tree: XmlTree): CslAffixes => ({
  ...prop("prefix", rawAttr(tree, "prefix")),
  ...prop("suffix", rawAttr(tree, "suffix")),
});

/**
 * @since 0.9.0
 */
export const formattingOf = (tree: XmlTree): CslFormatting => ({
  ...prop("fontStyle", enumAttr(tree, "font-style", ["normal", "italic", "oblique"])),
  ...prop("fontVariant", enumAttr(tree, "font-variant", ["normal", "small-caps"])),
  ...prop("fontWeight", enumAttr(tree, "font-weight", ["normal", "bold", "light"])),
  ...prop("verticalAlign", enumAttr(tree, "vertical-align", ["baseline", "sup", "sub"])),
});
