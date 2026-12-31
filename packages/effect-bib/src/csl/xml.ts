/**
 * The XML front end of the CSL reader: style and locale XML text decoded into
 * a Schema-checked element tree, bounded and total (an `Effect` that fails
 * with a typed {@link CslXmlError}, never throws).
 *
 * @module effect-bib/csl/xml
 * @since 0.8.0
 */

// The experimental Xml module is the reason `./Csl` is its own entry point.
// @effect-diagnostics experimentalApiUsage:off
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as Stream from "effect/Stream";
import * as Xml from "effect/encoding/Xml";
import { MAX_INPUT_LENGTH } from "../Parse.ts";

/**
 * Why CSL XML text did not read: over the shared input cap, not well-formed
 * XML, a well-formed document whose root is not the expected element, or a
 * dependent style, which has no formatting of its own. The
 * one-based `line` / `column` are those of the XML decoder's fault, when it
 * has one; no input text is ever included.
 *
 * @since 0.8.0
 */
export class CslXmlError extends Schema.TaggedError<
  CslXmlError,
  { readonly brand: unique symbol }
>()("CslXmlError", {
  reason: Schema.Literals(["too-large", "not-well-formed", "wrong-root", "dependent-style"]),
  line: Schema.optional(Schema.Int),
  column: Schema.optional(Schema.Int),
  /** The style that a `dependent-style` takes its formatting from, by its link. */
  parent: Schema.optional(Schema.String),
}) {}

/**
 * One XML element as plain data: its name as written, its attributes, and
 * its children (elements and character data). The recursive
 * {@link XmlTree} schema decodes the streaming decoder's `Xml.Element`
 * into this closed shape before any CSL structure is read.
 *
 * @since 0.8.0
 */
interface XmlElementNode {
  readonly name: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly children: ReadonlyArray<XmlElementNode | string>;
}

/**
 * The runtime schema for {@link XmlTree}: the streaming decoder's
 * `Xml.Element` decoded into the closed {@link XmlTree} shape.
 *
 * @since 0.8.0
 */
const XmlTree: Schema.Codec<XmlElementNode> = Schema.Struct({
  name: Schema.String,
  attributes: Schema.Record(Schema.String, Schema.String),
  children: Schema.Array(
    Schema.Union([Schema.String, Schema.suspend((): Schema.Codec<XmlElementNode> => XmlTree)]),
  ),
});

/**
 * One XML element as plain data: its name as written, its attributes, and
 * its children (elements and character data).
 *
 * @since 0.8.0
 */
export type XmlTree = typeof XmlTree.Type;

/** How deep the decoder lets elements nest; CSL styles nest a dozen at most. */
const MAX_DEPTH = 64;

/** The `not-well-formed` error, with the decoder's position when it has one. */
const notWellFormed = (line?: number, column?: number): CslXmlError =>
  new CslXmlError({
    reason: "not-well-formed",
    ...prop("line", Option.fromNullishOr(line)),
    ...prop("column", Option.fromNullishOr(column)),
  });

/** The `wrong-root` error. */
const wrongRoot = (): CslXmlError => new CslXmlError({ reason: "wrong-root" });

/** An element's name without its namespace prefix. */
const localName = (element: Xml.Element): string =>
  element.localName ?? element.name.slice(element.name.indexOf(":") + 1);

/**
 * Reads the root element of a CSL document (`rootName`, under any namespace
 * prefix or none) as an {@link XmlTree}, within the shared input cap. Fails
 * with {@link CslXmlError}: `too-large` over the cap, `not-well-formed` on
 * malformed XML (with the decoder's line and column), `wrong-root` when the
 * document is well-formed but its root is not `rootName`.
 *
 * @since 0.8.0
 */
export const readXmlRoot = (
  content: string,
  rootName: string,
): Effect.Effect<XmlTree, CslXmlError> =>
  Effect.suspend(() => {
    if (content.length > MAX_INPUT_LENGTH) {
      return Effect.fail(new CslXmlError({ reason: "too-large" }));
    }
    return Stream.make(content).pipe(
      Stream.pipeThroughChannel(Xml.decodeString({ maxDepth: MAX_DEPTH })),
      Stream.pipeThroughChannel(Xml.elements(["*"], { maxElementSize: MAX_INPUT_LENGTH })),
      Stream.runHead,
      Effect.mapError((error) => notWellFormed(error.line, error.column)),
      Effect.flatMap((maybeRoot) =>
        Effect.fromOption(maybeRoot, wrongRoot).pipe(
          Effect.filterOrFail((element) => localName(element) === rootName, wrongRoot),
          Effect.flatMap((element) =>
            Effect.fromOption(Schema.decodeOption(XmlTree)(element), notWellFormed),
          ),
        ),
      ),
    );
  });

/** The child elements of `tree` named `name` (names are compared as written, prefix included).  *
 * @since 0.8.0
 */
export const kids = (tree: XmlTree, name: string): ReadonlyArray<XmlTree> =>
  Array.filter(
    tree.children,
    (child): child is XmlTree => !Predicate.isString(child) && child.name === name,
  );

/** The first child element of `tree` named `name`.  *
 * @since 0.8.0
 */
export const kid = (tree: XmlTree, name: string): Option.Option<XmlTree> =>
  Array.head(kids(tree, name));

/**
 * An attribute's value as written, empty or not: `initialize-with=""` is not
 * the same as leaving it out.
 *
 * @since 0.9.0
 */
export const rawAttr = (tree: XmlTree, name: string): Option.Option<string> =>
  Option.fromNullishOr(tree.attributes[name]);

/**
 * An attribute's value with whitespace runs collapsed to one space (XML
 * already folds newlines), when present and non-blank. Not trimmed: CSL's
 * `delimiter=" "`, `prefix="("` and friends carry meaningful edge spaces.
 *
 * @since 0.8.0
 */
export const attr = (tree: XmlTree, name: string): Option.Option<string> => {
  const raw = tree.attributes[name];
  if (raw === undefined) return Option.none();
  const value = raw.replace(/\s+/g, " ");
  return String.isNonEmpty(value) ? Option.some(value) : Option.none();
};

/** An attribute's value trimmed, for the enumerated and boolean attributes.  *
 * @since 0.8.0
 */
export const attrTrimmed = (tree: XmlTree, name: string): Option.Option<string> =>
  Option.map(attr(tree, name), (value) => value.trim());

/** All the character data under `tree`, whitespace collapsed.  *
 * @since 0.8.0
 */
export const rawText = (tree: XmlTree): string =>
  Array.map(tree.children, (child) => (Predicate.isString(child) ? child : rawText(child))).join(
    "",
  );

/** `tree`'s text, trimmed and whitespace-collapsed, when it has any.  *
 * @since 0.8.0
 */
export const textOf = (tree: XmlTree): Option.Option<string> => {
  const text = rawText(tree).replace(/\s+/g, " ").trim();
  return String.isNonEmpty(text) ? Option.some(text) : Option.none();
};

/**
 * `{ [key]: value }` when `value` is `Some`, else `{}` — for adding an optional
 * property to an object literal without a conditional spread.
 *
 * @since 0.8.0
 */
export const prop = <K extends string, V>(
  key: K,
  value: Option.Option<V>,
): Partial<Record<K, V>> => {
  const out: Partial<Record<K, V>> = {};
  if (Option.isSome(value)) out[key] = value.value;
  return out;
};
