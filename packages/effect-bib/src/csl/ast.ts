/**
 * The typed AST of a CSL 1.0.2 style: `info`, the style's options, its
 * `macro`s and `locale` overrides, the `citation` and `bibliography`
 * sections, and the render nodes a layout is built from. Built from an
 * {@link XmlTree} by total functions: an unknown element is skipped, a missing
 * attribute takes its default, so any `<style>` document parses to a thinner
 * AST and never throws.
 *
 * @module effect-bib/csl/ast
 * @since 0.8.0
 */

import { constant } from "effect/Function";
import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { type CslDatePart, type CslLocalePart, datePartsOf, localePartOf } from "./locale.ts";
import {
  affixesOf,
  boolAttr,
  type CslAffixes,
  type CslFormatting,
  CslTextCase,
  enumAttr,
  formattingOf,
} from "./shared.ts";
import { attr, attrTrimmed, kid, kids, prop, rawAttr, textOf, type XmlTree } from "./xml.ts";

/**
 * The attributes every inline render node takes: affixes, formatting, and a
 * bibliography's `display` block.
 *
 * @since 0.9.0
 */
export interface CslInline extends CslAffixes, CslFormatting {
  readonly display?: "block" | "left-margin" | "right-inline" | "indent";
}

/**
 * Where a `cs:text` node's content comes from.
 *
 * @since 0.8.0
 */
export type CslTextSource =
  | { readonly _tag: "Variable"; readonly variable: string; readonly form?: string }
  | { readonly _tag: "Macro"; readonly name: string }
  | { readonly _tag: "Value"; readonly value: string }
  | {
      readonly _tag: "Term";
      readonly term: string;
      readonly form?: string;
      readonly plural?: boolean;
    };

/**
 * A `cs:text` node: a variable, a macro, a literal value, or a locale term.
 *
 * @since 0.8.0
 */
export interface CslTextNode extends CslInline {
  readonly _tag: "Text";
  readonly source: CslTextSource;
  readonly textCase?: CslTextCase;
  readonly stripPeriods?: boolean;
  readonly quotes?: boolean;
}

/**
 * How a `cs:number` writes its number.
 *
 * @since 0.8.0
 */
export type CslNumberForm = "numeric" | "ordinal" | "long-ordinal" | "roman";

/**
 * A `cs:number` node.
 *
 * @since 0.8.0
 */
export interface CslNumberNode extends CslInline {
  readonly _tag: "Number";
  readonly variable: string;
  readonly form?: CslNumberForm;
  readonly textCase?: CslTextCase;
}

/**
 * A `cs:date` node: with a `form`, the locale's format of that form, which
 * its own date parts adjust; without one, its date parts as they are.
 *
 * @since 0.8.0
 */
export interface CslDateNode extends CslInline {
  readonly _tag: "Date";
  readonly variable: string;
  readonly form?: "text" | "numeric";
  /** Which parts a localised date shows; all of them by default. */
  readonly show?: "year-month-day" | "year-month" | "year";
  readonly dateParts: readonly CslDatePart[];
  readonly delimiter?: string;
  readonly textCase?: CslTextCase;
}

/**
 * A `cs:name-part`: how the family or the given names are written.
 *
 * @since 0.9.0
 */
export interface CslNamePart extends CslAffixes, CslFormatting {
  readonly textCase?: CslTextCase;
}

/**
 * The options of a name list. They are inherited: a `cs:name` leaves out
 * what the citation or bibliography, or the style, sets for all of its names.
 *
 * @since 0.8.0
 */
export interface CslNameOptions {
  readonly and?: "text" | "symbol";
  readonly delimiter?: string;
  readonly delimiterPrecedesLast?: CslPrecedes;
  readonly delimiterPrecedesEtAl?: CslPrecedes;
  readonly etAlMin?: number;
  readonly etAlUseFirst?: number;
  readonly etAlSubsequentMin?: number;
  readonly etAlSubsequentUseFirst?: number;
  readonly etAlUseLast?: boolean;
  readonly form?: "long" | "short" | "count";
  readonly initialize?: boolean;
  readonly initializeWith?: string;
  readonly nameAsSortOrder?: "all" | "first";
  readonly sortSeparator?: string;
}

/**
 * When a delimiter comes before the last name or "et al.".
 *
 * @since 0.9.0
 */
export type CslPrecedes = "always" | "contextual" | "never" | "after-inverted-name";

/**
 * A `cs:names` node: one or more name variables, and what to render when all
 * of them are empty.
 *
 * @since 0.8.0
 */
export interface CslNamesNode extends CslInline {
  readonly _tag: "Names";
  readonly variables: readonly string[];
  /** Between the lists of two variables. */
  readonly delimiter?: string;
  readonly name?: CslNameNode;
  readonly etAl?: CslFormatting & { readonly term?: string };
  readonly label?: CslLabelOptions;
  /** Whether the label comes before the names. */
  readonly labelFirst: boolean;
  readonly substitute: readonly CslRenderNode[];
}

/**
 * A `cs:name`: its options, and how it and its parts are formatted.
 *
 * @since 0.9.0
 */
export interface CslNameNode extends CslAffixes, CslFormatting {
  readonly options: CslNameOptions;
  readonly family?: CslNamePart;
  readonly given?: CslNamePart;
}

/**
 * What a label looks like, whichever variable it is for.
 *
 * @since 0.9.0
 */
export interface CslLabelOptions extends CslInline {
  readonly form?: string;
  readonly plural?: "always" | "contextual" | "never";
  readonly textCase?: CslTextCase;
  readonly stripPeriods?: boolean;
}

/**
 * A `cs:label` node: the term for a variable, if the record has the variable.
 *
 * @since 0.8.0
 */
export interface CslLabelNode extends CslLabelOptions {
  readonly _tag: "Label";
  readonly variable: string;
}

/**
 * A `cs:group` node: its children joined by the delimiter. Nothing at all,
 * affixes included, when it reads variables and every one is empty.
 *
 * @since 0.8.0
 */
export interface CslGroupNode extends CslInline {
  readonly _tag: "Group";
  readonly delimiter?: string;
  readonly children: readonly CslRenderNode[];
}

/**
 * One test of a `cs:if`: each value of each of its attributes is one.
 *
 * @since 0.9.0
 */
export interface CslTest {
  readonly kind:
    | "type"
    | "variable"
    | "is-numeric"
    | "is-uncertain-date"
    | "locator"
    | "position"
    | "disambiguate";
  readonly value: string;
}

/**
 * The tests of a `cs:if` or `cs:else-if`, and how many of them must hold.
 *
 * @since 0.8.0
 */
export interface CslCondition {
  readonly tests: readonly CslTest[];
  readonly match: "all" | "any" | "none";
}

/**
 * A `cs:choose` node: `if` / `else-if` branches in order, then `else`.
 *
 * @since 0.8.0
 */
export interface CslChooseNode {
  readonly _tag: "Choose";
  readonly branches: ReadonlyArray<{
    readonly condition: CslCondition;
    readonly nodes: readonly CslRenderNode[];
  }>;
  readonly elseNodes: readonly CslRenderNode[];
}

/**
 * One render node of a layout, macro or substitute.
 *
 * @since 0.8.0
 */
export type CslRenderNode =
  | CslTextNode
  | CslNumberNode
  | CslDateNode
  | CslNamesNode
  | CslLabelNode
  | CslGroupNode
  | CslChooseNode;

/**
 * A `cs:layout`. A citation's `delimiter` goes between its cites.
 *
 * @since 0.8.0
 */
export interface CslLayout extends CslAffixes, CslFormatting {
  readonly delimiter?: string;
  readonly nodes: readonly CslRenderNode[];
}

/**
 * One `cs:key` of a `cs:sort`.
 *
 * @since 0.8.0
 */
export interface CslSortKey {
  readonly variable?: string;
  readonly macro?: string;
  readonly direction: "ascending" | "descending";
  /** Name-list limits in place of the names' own, for this key. */
  readonly names: Pick<CslNameOptions, "etAlMin" | "etAlUseFirst" | "etAlUseLast">;
}

/**
 * What a `cs:citation` and a `cs:bibliography` share.
 *
 * @since 0.8.0
 */
export interface CslSection {
  readonly sort: readonly CslSortKey[];
  readonly layout: CslLayout;
  readonly names: CslNameOptions;
  readonly namesDelimiter?: string;
}

/**
 * How far given names are added to tell cites apart.
 *
 * @since 0.9.0
 */
export const CslGivenNameRule = Schema.Literals([
  "all-names",
  "all-names-with-initials",
  "primary-name",
  "primary-name-with-initials",
  "by-cite",
]);

/**
 * How far given names are added to tell cites apart.
 *
 * @since 0.9.0
 */
export type CslGivenNameRule = typeof CslGivenNameRule.Type;

/**
 * A `cs:citation`: how cites are told apart, grouped and collapsed.
 *
 * @since 0.9.0
 */
export interface CslCitation extends CslSection {
  readonly addNames: boolean;
  readonly addGivenName: boolean;
  readonly givenNameRule: CslGivenNameRule;
  readonly addYearSuffix: boolean;
  readonly collapse?: "citation-number" | "year" | "year-suffix" | "year-suffix-ranged";
  readonly citeGroupDelimiter?: string;
  readonly yearSuffixDelimiter?: string;
  readonly afterCollapseDelimiter?: string;
  readonly nearNoteDistance: number;
}

/**
 * A `cs:bibliography`.
 *
 * @since 0.9.0
 */
export interface CslBibliography extends CslSection {
  readonly secondFieldAlign?: "flush" | "margin";
  readonly subsequentAuthorSubstitute?: string;
  readonly subsequentAuthorSubstituteRule:
    | "complete-all"
    | "complete-each"
    | "partial-each"
    | "partial-first";
}

/**
 * The `<info>` of a style: its id, title and citation format, plus the
 * `independent-parent` link of a dependent style, whose formatting is all in
 * that parent.
 *
 * @since 0.8.0
 */
export interface CslInfo {
  readonly id: string;
  readonly title: string;
  readonly category: string;
  readonly updated?: string;
  readonly summary?: string;
  readonly independentParent?: string;
}

/**
 * How a style formats page ranges.
 *
 * @since 0.9.0
 */
export const CslPageRangeFormat = Schema.Literals([
  "chicago",
  "chicago-15",
  "chicago-16",
  "expanded",
  "minimal",
  "minimal-two",
]);

/**
 * How a style formats page ranges.
 *
 * @since 0.9.0
 */
export type CslPageRangeFormat = typeof CslPageRangeFormat.Type;

/**
 * The parsed AST of a CSL 1.0.2 `<style>` document.
 *
 * @since 0.8.0
 */
export interface CslStyleAst {
  readonly info: CslInfo;
  readonly class: "in-text" | "note";
  readonly defaultLocale?: string;
  readonly pageRangeFormat?: CslPageRangeFormat;
  /** Whether a hyphen between given names stays in their initials. */
  readonly initializeWithHyphen: boolean;
  readonly demoteNonDroppingParticle: "never" | "sort-only" | "display-and-sort";
  readonly names: CslNameOptions;
  readonly namesDelimiter?: string;
  readonly macros: HashMap.HashMap<string, readonly CslRenderNode[]>;
  /** The style's own terms and dates, in place of the locale's. */
  readonly locales: readonly CslLocalePart[];
  readonly citation: CslCitation;
  /** None for a style that has no bibliography, as some note styles don't. */
  readonly bibliography: Option.Option<CslBibliography>;
}

// ── Attribute readers ─────────────────────────────────────────────────

const attrList = (tree: XmlTree, name: string): readonly string[] =>
  Option.match(attrTrimmed(tree, name), {
    onNone: constant([]),
    onSome: (value) => Array.filter(value.split(/\s+/), String.isNonEmpty),
  });

const intAttr = (tree: XmlTree, name: string): Option.Option<number> =>
  Option.filter(
    Option.map(attrTrimmed(tree, name), (value) => Number.parseInt(value, 10)),
    Number.isSafeInteger,
  );

const inlineOf = (tree: XmlTree): CslInline => ({
  ...affixesOf(tree),
  ...formattingOf(tree),
  ...prop("display", enumAttr(tree, "display", ["block", "left-margin", "right-inline", "indent"])),
});

const textCaseOf = (tree: XmlTree) =>
  prop("textCase", enumAttr(tree, "text-case", CslTextCase.literals));

const PRECEDES = ["always", "contextual", "never", "after-inverted-name"] as const;

/** Name options, which a `cs:name` spells without the `name-` its ancestors need. */
const nameOptionsOf = (tree: XmlTree, inherited: boolean): CslNameOptions => ({
  ...prop("and", enumAttr(tree, "and", ["text", "symbol"])),
  ...prop("delimiter", rawAttr(tree, inherited ? "name-delimiter" : "delimiter")),
  ...prop("delimiterPrecedesLast", enumAttr(tree, "delimiter-precedes-last", PRECEDES)),
  ...prop("delimiterPrecedesEtAl", enumAttr(tree, "delimiter-precedes-et-al", PRECEDES)),
  ...prop("etAlMin", intAttr(tree, "et-al-min")),
  ...prop("etAlUseFirst", intAttr(tree, "et-al-use-first")),
  ...prop("etAlSubsequentMin", intAttr(tree, "et-al-subsequent-min")),
  ...prop("etAlSubsequentUseFirst", intAttr(tree, "et-al-subsequent-use-first")),
  ...prop("etAlUseLast", boolAttr(tree, "et-al-use-last")),
  ...prop("form", enumAttr(tree, inherited ? "name-form" : "form", ["long", "short", "count"])),
  ...prop("initialize", boolAttr(tree, "initialize")),
  ...prop("initializeWith", rawAttr(tree, "initialize-with")),
  ...prop("nameAsSortOrder", enumAttr(tree, "name-as-sort-order", ["all", "first"])),
  ...prop("sortSeparator", rawAttr(tree, "sort-separator")),
});

// ── Render-node builders ────────────────────────────────────────────────

const textSourceOf = (tree: XmlTree): Option.Option<CslTextSource> =>
  Option.firstSomeOf([
    Option.map(attrTrimmed(tree, "variable"), (variable): CslTextSource => ({
      _tag: "Variable",
      variable,
      ...prop("form", attrTrimmed(tree, "form")),
    })),
    Option.map(attr(tree, "macro"), (name): CslTextSource => ({ _tag: "Macro", name })),
    Option.map(attr(tree, "term"), (term): CslTextSource => ({
      _tag: "Term",
      term,
      ...prop("form", attrTrimmed(tree, "form")),
      ...prop("plural", boolAttr(tree, "plural")),
    })),
    Option.map(rawAttr(tree, "value"), (value): CslTextSource => ({ _tag: "Value", value })),
  ]);

const textNodeOf = (tree: XmlTree): Option.Option<CslRenderNode> =>
  Option.map(textSourceOf(tree), (source): CslTextNode => ({
    _tag: "Text",
    source,
    ...inlineOf(tree),
    ...textCaseOf(tree),
    ...prop("stripPeriods", boolAttr(tree, "strip-periods")),
    ...prop("quotes", boolAttr(tree, "quotes")),
  }));

const numberNodeOf = (tree: XmlTree): Option.Option<CslRenderNode> =>
  Option.map(attrTrimmed(tree, "variable"), (variable): CslNumberNode => ({
    _tag: "Number",
    variable,
    ...inlineOf(tree),
    ...textCaseOf(tree),
    ...prop("form", enumAttr(tree, "form", ["numeric", "ordinal", "long-ordinal", "roman"])),
  }));

const dateNodeOf = (tree: XmlTree): Option.Option<CslRenderNode> =>
  Option.map(attrTrimmed(tree, "variable"), (variable): CslDateNode => ({
    _tag: "Date",
    variable,
    ...inlineOf(tree),
    ...textCaseOf(tree),
    ...prop("delimiter", rawAttr(tree, "delimiter")),
    ...prop("form", enumAttr(tree, "form", ["text", "numeric"])),
    ...prop("show", enumAttr(tree, "date-parts", ["year-month-day", "year-month", "year"])),
    dateParts: datePartsOf(tree),
  }));

const labelOptionsOf = (tree: XmlTree): CslLabelOptions => ({
  ...inlineOf(tree),
  ...textCaseOf(tree),
  ...prop("form", attrTrimmed(tree, "form")),
  ...prop("plural", enumAttr(tree, "plural", ["always", "contextual", "never"])),
  ...prop("stripPeriods", boolAttr(tree, "strip-periods")),
});

const labelNodeOf = (tree: XmlTree): Option.Option<CslRenderNode> =>
  Option.map(attrTrimmed(tree, "variable"), (variable): CslLabelNode => ({
    _tag: "Label",
    variable,
    ...labelOptionsOf(tree),
  }));

const namePartOf = (tree: XmlTree, name: string): Option.Option<CslNamePart> =>
  Option.map(
    Array.findFirst(kids(tree, "name-part"), (part) =>
      Option.contains(attrTrimmed(part, "name"), name),
    ),
    (part) => ({ ...affixesOf(part), ...formattingOf(part), ...textCaseOf(part) }),
  );

const nameNodeOf = (tree: XmlTree): CslNameNode => ({
  ...affixesOf(tree),
  ...formattingOf(tree),
  options: nameOptionsOf(tree, false),
  ...prop("family", namePartOf(tree, "family")),
  ...prop("given", namePartOf(tree, "given")),
});

const childIndex = (tree: XmlTree, name: string): number =>
  tree.children.findIndex((child) => !Predicate.isString(child) && child.name === name);

const namesNodeOf = (tree: XmlTree): Option.Option<CslRenderNode> => {
  const labelAt = childIndex(tree, "label");
  const nameAt = childIndex(tree, "name");
  return Option.some<CslNamesNode>({
    _tag: "Names",
    variables: attrList(tree, "variable"),
    ...inlineOf(tree),
    ...prop("delimiter", rawAttr(tree, "delimiter")),
    ...prop("name", Option.map(kid(tree, "name"), nameNodeOf)),
    ...prop(
      "etAl",
      Option.map(kid(tree, "et-al"), (etAl) => ({
        ...formattingOf(etAl),
        ...prop("term", attr(etAl, "term")),
      })),
    ),
    ...prop("label", Option.map(kid(tree, "label"), labelOptionsOf)),
    labelFirst: labelAt >= 0 && nameAt >= 0 && labelAt < nameAt,
    substitute: Array.flatMap(kids(tree, "substitute"), (sub) => renderNodesOf(sub.children)),
  });
};

const TESTS = [
  "type",
  "variable",
  "is-numeric",
  "is-uncertain-date",
  "locator",
  "position",
  "disambiguate",
] as const;

const conditionOf = (tree: XmlTree): CslCondition => ({
  tests: Array.flatMap(TESTS, (kind) =>
    Array.map(attrList(tree, kind), (value): CslTest => ({ kind, value })),
  ),
  match: Option.getOrElse(enumAttr(tree, "match", ["all", "any", "none"]), () => "all" as const),
});

const chooseNodeOf = (tree: XmlTree): CslChooseNode => ({
  _tag: "Choose",
  branches: Array.map(
    Array.filter(elementsOf(tree), ({ name }) => name === "if" || name === "else-if"),
    (branch) => ({ condition: conditionOf(branch), nodes: renderNodesOf(branch.children) }),
  ),
  elseNodes: Array.flatMap(kids(tree, "else"), (branch) => renderNodesOf(branch.children)),
});

const groupNodeOf = (tree: XmlTree): CslGroupNode => ({
  _tag: "Group",
  ...inlineOf(tree),
  ...prop("delimiter", rawAttr(tree, "delimiter")),
  children: renderNodesOf(tree.children),
});

const elementsOf = (tree: XmlTree): readonly XmlTree[] =>
  Array.filter(tree.children, (child): child is XmlTree => !Predicate.isString(child));

const BUILDERS = HashMap.fromIterable<string, (tree: XmlTree) => Option.Option<CslRenderNode>>([
  ["text", textNodeOf],
  ["number", numberNodeOf],
  ["date", dateNodeOf],
  ["names", namesNodeOf],
  ["label", labelNodeOf],
  ["group", (tree) => Option.some(groupNodeOf(tree))],
  ["choose", (tree) => Option.some(chooseNodeOf(tree))],
]);

/** The render nodes among `children`, in order; anything else is skipped. */
const renderNodesOf = (children: ReadonlyArray<XmlTree | string>): readonly CslRenderNode[] =>
  Array.getSomes(
    Array.map(children, (child) =>
      Predicate.isString(child)
        ? Option.none()
        : Option.flatMap(HashMap.get(BUILDERS, child.name), (build) => build(child)),
    ),
  );

// ── Section builders ──────────────────────────────────────────────────────

const sortKeyOf = (tree: XmlTree): CslSortKey => ({
  ...prop("variable", attrTrimmed(tree, "variable")),
  ...prop("macro", attr(tree, "macro")),
  direction: Option.getOrElse(
    enumAttr(tree, "sort", ["ascending", "descending"]),
    () => "ascending" as const,
  ),
  names: {
    ...prop("etAlMin", intAttr(tree, "names-min")),
    ...prop("etAlUseFirst", intAttr(tree, "names-use-first")),
    ...prop("etAlUseLast", boolAttr(tree, "names-use-last")),
  },
});

const sectionOf = (tree: XmlTree): CslSection => ({
  sort: Array.map(
    Array.flatMap(kids(tree, "sort"), (sort) => kids(sort, "key")),
    sortKeyOf,
  ),
  layout: Option.match(kid(tree, "layout"), {
    onNone: (): CslLayout => ({ nodes: [] }),
    onSome: (layout) => ({
      ...affixesOf(layout),
      ...formattingOf(layout),
      ...prop("delimiter", rawAttr(layout, "delimiter")),
      nodes: renderNodesOf(layout.children),
    }),
  }),
  names: nameOptionsOf(tree, true),
  ...prop("namesDelimiter", rawAttr(tree, "names-delimiter")),
});

const isTrue = (tree: XmlTree, name: string): boolean =>
  Option.contains(boolAttr(tree, name), true);

const citationOf = (tree: XmlTree): CslCitation => ({
  ...sectionOf(tree),
  addNames: isTrue(tree, "disambiguate-add-names"),
  addGivenName: isTrue(tree, "disambiguate-add-givenname"),
  givenNameRule: Option.getOrElse(
    enumAttr(tree, "givenname-disambiguation-rule", CslGivenNameRule.literals),
    () => "by-cite" as const,
  ),
  addYearSuffix: isTrue(tree, "disambiguate-add-year-suffix"),
  ...prop(
    "collapse",
    enumAttr(tree, "collapse", ["citation-number", "year", "year-suffix", "year-suffix-ranged"]),
  ),
  ...prop("citeGroupDelimiter", rawAttr(tree, "cite-group-delimiter")),
  ...prop("yearSuffixDelimiter", rawAttr(tree, "year-suffix-delimiter")),
  ...prop("afterCollapseDelimiter", rawAttr(tree, "after-collapse-delimiter")),
  nearNoteDistance: Option.getOrElse(intAttr(tree, "near-note-distance"), () => 5),
});

const bibliographyOf = (tree: XmlTree): CslBibliography => ({
  ...sectionOf(tree),
  ...prop("secondFieldAlign", enumAttr(tree, "second-field-align", ["flush", "margin"])),
  ...prop("subsequentAuthorSubstitute", rawAttr(tree, "subsequent-author-substitute")),
  subsequentAuthorSubstituteRule: Option.getOrElse(
    enumAttr(tree, "subsequent-author-substitute-rule", [
      "complete-all",
      "complete-each",
      "partial-each",
      "partial-first",
    ]),
    () => "complete-all" as const,
  ),
});

const infoOf = (tree: XmlTree): CslInfo => {
  const childText = (name: string) => Option.flatMap(kid(tree, name), textOf);
  const id = Option.getOrElse(childText("id"), constant(""));
  return {
    id,
    title: Option.getOrElse(childText("title"), constant(id)),
    category: Option.getOrElse(
      Option.firstSomeOf(
        Array.map(kids(tree, "category"), (category) => attrTrimmed(category, "citation-format")),
      ),
      constant(""),
    ),
    ...prop("updated", childText("updated")),
    ...prop("summary", childText("summary")),
    ...prop(
      "independentParent",
      Option.flatMap(
        Array.findFirst(kids(tree, "link"), (link) =>
          Option.contains(attrTrimmed(link, "rel"), "independent-parent"),
        ),
        (link) => attrTrimmed(link, "href"),
      ),
    ),
  };
};

/** An element with nothing in it, for a section a style leaves out. */
const EMPTY: XmlTree = { name: "", attributes: {}, children: [] };

/**
 * Parses a decoded `<style>` root element tree into a {@link CslStyleAst}.
 * Total: unknown elements are skipped and missing attributes take their
 * defaults.
 *
 * @since 0.8.0
 */
export const styleFromRoot = (root: XmlTree): CslStyleAst => ({
  info: infoOf(Option.getOrElse(kid(root, "info"), () => EMPTY)),
  class: Option.getOrElse(enumAttr(root, "class", ["in-text", "note"]), () => "in-text" as const),
  ...prop("defaultLocale", attrTrimmed(root, "default-locale")),
  ...prop("pageRangeFormat", enumAttr(root, "page-range-format", CslPageRangeFormat.literals)),
  initializeWithHyphen: Option.getOrElse(boolAttr(root, "initialize-with-hyphen"), () => true),
  demoteNonDroppingParticle: Option.getOrElse(
    enumAttr(root, "demote-non-dropping-particle", ["never", "sort-only", "display-and-sort"]),
    () => "display-and-sort" as const,
  ),
  names: nameOptionsOf(root, true),
  ...prop("namesDelimiter", rawAttr(root, "names-delimiter")),
  macros: HashMap.fromIterable(
    Array.getSomes(
      Array.map(kids(root, "macro"), (macro) =>
        Option.map(attr(macro, "name"), (name) => [name, renderNodesOf(macro.children)] as const),
      ),
    ),
  ),
  locales: Array.map(kids(root, "locale"), localePartOf),
  citation: citationOf(Option.getOrElse(kid(root, "citation"), () => EMPTY)),
  bibliography: Option.map(kid(root, "bibliography"), bibliographyOf),
});
