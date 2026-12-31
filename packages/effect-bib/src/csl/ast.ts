/**
 * The typed AST of a CSL 1.0.2 style: `info`, `macro`, the `citation` and
 * `bibliography` sections with their layouts and sort keys, and the render
 * nodes a layout is built from (`text`, `names` with `name` / `et-al` /
 * `substitute`, `date` with `date-part`, `number`, `label`, `group`, and
 * `choose` / `if`). Built from an {@link XmlTree} by total functions — an
 * unknown element is skipped, a missing attribute takes its default — so
 * any `<style>` document parses to a thinner AST, never throws.
 *
 * @module effect-bib/csl/ast
 * @since 0.8.0
 */

import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as String from "effect/String";
import { attr, attrTrimmed, kid, kids, prop, textOf, type XmlTree } from "./xml.ts";

/**
 * A CSL `text-case` value.
 *
 * @since 0.8.0
 */
export const CslTextCase = [
  "capitalize-first",
  "capitalize-all",
  "sentence",
  "upper",
  "lower",
] as const;

/**
 * A CSL `text-case` value.
 *
 * @since 0.8.0
 */
export type CslTextCase = (typeof CslTextCase)[number];

/**
 * A CSL `cs:name` `form` value.
 *
 * @since 0.8.0
 */
export type CslNameForm = "long" | "short" | "count";

/**
 * A CSL `cs:number` `form` value.
 *
 * @since 0.8.0
 */
export type CslNumberForm = "numeric" | "ordinal" | "long-ordinal" | "short-ordinal";

/**
 * A CSL `cs:date` `form` value.
 *
 * @since 0.8.0
 */
export type CslDateForm = "long" | "short" | "numeric" | "text";

/**
 * A CSL `cs:label` `form` value.
 *
 * @since 0.8.0
 */
export type CslLabelForm = "long" | "short";

/**
 * A CSL `match` value on `if` / `else-if`.
 *
 * @since 0.8.0
 */
export type CslMatch = "all" | "any" | "none";

/**
 * A CSL sort direction.
 *
 * @since 0.8.0
 */
export type CslSortDirection = "ascending" | "descending";

/** Where a `cs:text` node's content comes from.  *
 * @since 0.8.0
 */
export type CslTextSource =
  | { readonly _tag: "Variable"; readonly variable: string }
  | { readonly _tag: "Macro"; readonly name: string }
  | { readonly _tag: "Value"; readonly value: string }
  | { readonly _tag: "Term"; readonly term: string };

/** The shared affix / delimiter attributes of the inline render nodes.  *
 * @since 0.8.0
 */
export interface CslAffixes {
  readonly prefix?: string;
  readonly suffix?: string;
  readonly delimiter?: string;
}

/**
 * A `cs:text` node: a variable, a macro, a literal value, or a locale term,
 * with optional case transform, period stripping, quotation and affixes.
 *
 * @since 0.8.0
 */
export interface CslTextNode extends CslAffixes {
  readonly _tag: "Text";
  readonly source: CslTextSource;
  readonly textCase?: CslTextCase;
  readonly stripPeriods?: boolean;
  readonly quotes?: boolean;
}

/**
 * A `cs:number` node.
 *
 * @since 0.8.0
 */
export interface CslNumberNode extends CslAffixes {
  readonly _tag: "Number";
  readonly variable: string;
  readonly form?: CslNumberForm;
}

/**
 * One `cs:date-part` of a `cs:date` node.
 *
 * @since 0.8.0
 */
export interface CslDatePartNode {
  readonly name: "year" | "month" | "day";
  readonly form?: string;
  readonly range?: string;
}

/**
 * A `cs:date` node, with an optional `date-parts` override.
 *
 * @since 0.8.0
 */
export interface CslDateNode extends CslAffixes {
  readonly _tag: "Date";
  readonly variable: string;
  readonly form?: CslDateForm;
  readonly dateParts?: readonly CslDatePartNode[];
}

/**
 * A `cs:name` child of `cs:names`: the per-name formatting options.
 *
 * @since 0.8.0
 */
export interface CslNameOptions {
  /** `"text"` (the locale's "and"), `"symbol"` (`&`), or a literal joiner. */
  readonly and?: string;
  readonly delimiter?: string;
  readonly delimiterPrecedesLast?: "always" | "contextual" | "never";
  readonly etAlMin?: number;
  readonly useFirst?: number;
  readonly form?: CslNameForm;
  readonly initializeWith?: string;
  readonly nameAsSortOrder?: "all" | "first";
  readonly sortSeparator?: string;
}

/**
 * A `cs:names` node: a name variable, with `name` options, an `et-al` term
 * override, and `substitute` nodes rendered when the variable is empty.
 *
 * @since 0.8.0
 */
export interface CslNamesNode extends CslAffixes {
  readonly _tag: "Names";
  readonly variable: string;
  readonly name: CslNameOptions;
  readonly etAlTerm?: string;
  readonly substitute?: readonly CslRenderNode[];
}

/**
 * A `cs:label` node.
 *
 * @since 0.8.0
 */
export interface CslLabelNode extends CslAffixes {
  readonly _tag: "Label";
  readonly variable: string;
  readonly form?: CslLabelForm;
  readonly plural?: "always" | "contextual" | "never";
  readonly textCase?: CslTextCase;
  readonly stripPeriods?: boolean;
}

/**
 * A `cs:group` node: its children joined by the delimiter (a child's own
 * `delimiter` overrides it), suppressed whole — affixes included — when
 * every child renders empty.
 *
 * @since 0.8.0
 */
export interface CslGroupNode extends CslAffixes {
  readonly _tag: "Group";
  readonly children: readonly CslRenderNode[];
}

/**
 * One `cs:if` / `cs:else-if` test: the item `type`s, variables and numeric
 * variables it checks, combined per `match` (`all` by default).
 *
 * @since 0.8.0
 */
export interface CslCondition {
  readonly types?: readonly string[];
  readonly variables?: readonly string[];
  readonly isNumeric?: readonly string[];
  readonly match: CslMatch;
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
  readonly elseNodes?: readonly CslRenderNode[];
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
 * A `cs:macro`.
 *
 * @since 0.8.0
 */
export interface CslMacro {
  readonly name: string;
  readonly nodes: readonly CslRenderNode[];
}

/**
 * A `cs:layout`: the render nodes of a citation or bibliography, joined by
 * the delimiter, with affixes.
 *
 * @since 0.8.0
 */
export interface CslLayout extends CslAffixes {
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
  readonly direction: CslSortDirection;
}

/**
 * A `cs:citation` or `cs:bibliography` section: its optional `cs:sort` and
 * its `cs:layout`.
 *
 * @since 0.8.0
 */
export interface CslSection {
  readonly sort?: readonly CslSortKey[];
  readonly layout?: CslLayout;
}

/**
 * The `<info>` of a style: its id, title and category, plus the
 * `independent-parent` link of a dependent style.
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
 * The parsed AST of a CSL 1.0.2 `<style>` document.
 *
 * @since 0.8.0
 */
export interface CslStyleAst {
  readonly info: CslInfo;
  readonly macros: HashMap.HashMap<string, CslMacro>;
  readonly citation: CslSection;
  readonly bibliography: CslSection;
}

// ── Attribute readers ─────────────────────────────────────────────────

/** A whitespace- or comma-separated attribute as a list. */
const attrList = (tree: XmlTree, name: string): Option.Option<readonly string[]> =>
  Option.map(attrTrimmed(tree, name), (value) =>
    Array.filter(value.split(/[\s,]+/), String.isNonEmpty),
  );

/** An integer attribute. */
const intAttr = (tree: XmlTree, name: string): Option.Option<number> =>
  Option.flatMap(attrTrimmed(tree, name), (value) => {
    const parsed = Number.parseInt(value, 10);
    return Number.isSafeInteger(parsed) ? Option.some(parsed) : Option.none();
  });

/** A boolean attribute (`"true"`). */
const boolAttr = (tree: XmlTree, name: string): Option.Option<boolean> =>
  Option.map(attrTrimmed(tree, name), (value) => value === "true");

/** An attribute narrowed to one of `values`, else `None`. */
const enumAttr = <A extends string>(
  tree: XmlTree,
  name: string,
  values: readonly A[],
): Option.Option<A> =>
  Option.flatMap(attrTrimmed(tree, name), (value) =>
    Array.findFirst(values, (candidate) => candidate === value),
  );

/** The affix / delimiter attributes shared by the inline render nodes. */
const affixesOf = (tree: XmlTree): CslAffixes => {
  const prefix = attr(tree, "prefix");
  const suffix = attr(tree, "suffix");
  const delimiter = attr(tree, "delimiter");
  return {
    ...prop("prefix", prefix),
    ...prop("suffix", suffix),
    ...prop("delimiter", delimiter),
  };
};

// ── Render-node builders ────────────────────────────────────────────────

const textSourceOf = (tree: XmlTree): Option.Option<CslTextSource> =>
  Option.firstSomeOf([
    Option.map(attr(tree, "variable"), (variable): CslTextSource => ({
      _tag: "Variable",
      variable,
    })),
    Option.map(attr(tree, "macro"), (name): CslTextSource => ({ _tag: "Macro", name })),
    Option.map(attr(tree, "term"), (term): CslTextSource => ({ _tag: "Term", term })),
    Option.map(attr(tree, "value"), (value): CslTextSource => ({ _tag: "Value", value })),
  ]);

const textNodeOf = (tree: XmlTree): Option.Option<CslTextNode> =>
  Option.map(textSourceOf(tree), (source): CslTextNode => {
    const textCase = enumAttr(tree, "text-case", CslTextCase);
    const stripPeriods = boolAttr(tree, "strip-periods");
    const quotes = boolAttr(tree, "quotes");
    return {
      _tag: "Text",
      source,
      ...affixesOf(tree),
      ...prop("textCase", textCase),
      ...prop("stripPeriods", stripPeriods),
      ...prop("quotes", quotes),
    };
  });

const numberNodeOf = (tree: XmlTree): Option.Option<CslNumberNode> =>
  Option.map(attr(tree, "variable"), (variable): CslNumberNode => {
    const form = enumAttr(tree, "form", [
      "numeric",
      "ordinal",
      "long-ordinal",
      "short-ordinal",
    ] as const);
    return {
      _tag: "Number",
      variable,
      ...affixesOf(tree),
      ...prop("form", form),
    };
  });

const datePartNodeOf = (tree: XmlTree): Option.Option<CslDatePartNode> => {
  const name = enumAttr(tree, "name", ["year", "month", "day"] as const);
  if (Option.isNone(name)) return Option.none();
  const form = attr(tree, "form");
  const range = attr(tree, "range");
  return Option.some({
    name: name.value,
    ...prop("form", form),
    ...prop("range", range),
  });
};

const dateNodeOf = (tree: XmlTree): Option.Option<CslDateNode> =>
  Option.map(attr(tree, "variable"), (variable): CslDateNode => {
    const form = enumAttr(tree, "form", ["long", "short", "numeric", "text"] as const);
    const dateParts = Array.getSomes(Array.map(kids(tree, "date-part"), datePartNodeOf));
    return {
      _tag: "Date",
      variable,
      ...affixesOf(tree),
      ...prop("form", form),
      ...prop<"dateParts", readonly CslDatePartNode[]>(
        "dateParts",
        Array.isReadonlyArrayNonEmpty(dateParts) ? Option.some(dateParts) : Option.none(),
      ),
    };
  });

const nameOptionsOf = (tree: XmlTree): CslNameOptions => {
  const and = attr(tree, "and");
  const delimiter = attr(tree, "delimiter");
  const delimiterPrecedesLast = enumAttr(tree, "delimiter-precedes-last", [
    "always",
    "contextual",
    "never",
  ] as const);
  const etAlMin = intAttr(tree, "et-al-min");
  const useFirst = intAttr(tree, "use-first");
  const form = enumAttr(tree, "form", ["long", "short", "count"] as const);
  const initializeWith = attr(tree, "initialize-with");
  const nameAsSortOrder = enumAttr(tree, "name-as-sort-order", ["all", "first"] as const);
  const sortSeparator = attr(tree, "sort-separator");
  return {
    ...prop("and", and),
    ...prop("delimiter", delimiter),
    ...prop("delimiterPrecedesLast", delimiterPrecedesLast),
    ...prop("etAlMin", etAlMin),
    ...prop("useFirst", useFirst),
    ...prop("form", form),
    ...prop("initializeWith", initializeWith),
    ...prop("nameAsSortOrder", nameAsSortOrder),
    ...prop("sortSeparator", sortSeparator),
  };
};

const namesNodeOf = (tree: XmlTree): Option.Option<CslNamesNode> =>
  Option.map(attr(tree, "variable"), (variable): CslNamesNode => {
    const name = Option.getOrElse(Option.map(kid(tree, "name"), nameOptionsOf), () => ({}));
    const etAlTerm = Option.flatMap(kid(tree, "et-al"), (etAl) => attr(etAl, "term"));
    const substitute = renderNodesOf(
      Array.flatMap(kids(tree, "substitute"), (sub) => sub.children),
    );
    return {
      _tag: "Names",
      variable,
      name,
      ...affixesOf(tree),
      ...prop("etAlTerm", etAlTerm),
      ...prop<"substitute", readonly CslRenderNode[]>(
        "substitute",
        Array.isReadonlyArrayNonEmpty(substitute) ? Option.some(substitute) : Option.none(),
      ),
    };
  });

const labelNodeOf = (tree: XmlTree): Option.Option<CslLabelNode> =>
  Option.map(attr(tree, "variable"), (variable): CslLabelNode => {
    const form = enumAttr(tree, "form", ["long", "short"] as const);
    const plural = enumAttr(tree, "plural", ["always", "contextual", "never"] as const);
    const textCase = enumAttr(tree, "text-case", CslTextCase);
    const stripPeriods = boolAttr(tree, "strip-periods");
    return {
      _tag: "Label",
      variable,
      ...affixesOf(tree),
      ...prop("form", form),
      ...prop("plural", plural),
      ...prop("textCase", textCase),
      ...prop("stripPeriods", stripPeriods),
    };
  });

const conditionOf = (tree: XmlTree): CslCondition => {
  const types = attrList(tree, "type");
  const variables = attrList(tree, "variable");
  const isNumeric = attrList(tree, "is-numeric");
  const match = enumAttr(tree, "match", ["all", "any", "none"] as const);
  return {
    ...prop("types", types),
    ...prop("variables", variables),
    ...prop("isNumeric", isNumeric),
    match: Option.getOrElse(match, () => "all" as const),
  };
};

const chooseNodeOf = (tree: XmlTree): CslChooseNode => {
  const branches = Array.getSomes(
    Array.map(tree.children, (child) => {
      if (Predicate.isString(child) || (child.name !== "if" && child.name !== "else-if")) {
        return Option.none();
      }
      return Option.some({
        condition: conditionOf(child),
        nodes: renderNodesOf(child.children),
      });
    }),
  );
  const elseNodes = renderNodesOf(
    Array.flatMap(kids(tree, "else"), (elseElement) => elseElement.children),
  );
  return {
    _tag: "Choose",
    branches,
    ...prop<"elseNodes", readonly CslRenderNode[]>(
      "elseNodes",
      Array.isReadonlyArrayNonEmpty(elseNodes) ? Option.some(elseNodes) : Option.none(),
    ),
  };
};

const groupNodeOf = (tree: XmlTree): CslGroupNode => ({
  _tag: "Group",
  children: renderNodesOf(tree.children),
  ...affixesOf(tree),
});

/** One child element of `children` as a render node, when it is one. */
const renderNodeOf = (tree: XmlTree): Option.Option<CslRenderNode> =>
  Option.firstSomeOf([
    tree.name === "text" ? textNodeOf(tree) : Option.none(),
    tree.name === "number" ? numberNodeOf(tree) : Option.none(),
    tree.name === "date" ? dateNodeOf(tree) : Option.none(),
    tree.name === "names" ? namesNodeOf(tree) : Option.none(),
    tree.name === "label" ? labelNodeOf(tree) : Option.none(),
    tree.name === "group" ? Option.some(groupNodeOf(tree)) : Option.none(),
    tree.name === "choose" ? Option.some(chooseNodeOf(tree)) : Option.none(),
  ]);

/** The render nodes among `children`, in order; anything else is skipped. */
const renderNodesOf = (children: ReadonlyArray<XmlTree | string>): readonly CslRenderNode[] =>
  Array.getSomes(
    Array.map(
      Array.filter(children, (child): child is XmlTree => !Predicate.isString(child)),
      renderNodeOf,
    ),
  );

// ── Section builders ──────────────────────────────────────────────────────

const sortKeyOf = (tree: XmlTree): Option.Option<CslSortKey> => {
  const direction = enumAttr(tree, "sort", ["ascending", "descending"] as const);
  const variable = attr(tree, "variable");
  const macro = attr(tree, "macro");
  if (Option.isNone(variable) && Option.isNone(macro)) return Option.none();
  return Option.some({
    ...prop("variable", variable),
    ...prop("macro", macro),
    direction: Option.getOrElse(direction, () => "ascending" as const),
  });
};

const layoutOf = (tree: XmlTree): CslLayout => ({
  nodes: renderNodesOf(tree.children),
  ...affixesOf(tree),
});

const sectionOf = (tree: XmlTree): CslSection => {
  const sort = Array.getSomes(
    Array.map(
      Array.flatMap(kids(tree, "sort"), (sortElement) => kids(sortElement, "key")),
      sortKeyOf,
    ),
  );
  const layout = Option.map(kid(tree, "layout"), layoutOf);
  return {
    ...prop<"sort", readonly CslSortKey[]>(
      "sort",
      Array.isReadonlyArrayNonEmpty(sort) ? Option.some(sort) : Option.none(),
    ),
    ...prop("layout", layout),
  };
};

const infoOf = (tree: XmlTree): CslInfo => {
  const id = Option.getOrElse(attr(tree, "id"), () => "");
  const title = Option.getOrElse(Option.flatMap(kid(tree, "title"), textOf), () => id);
  const category = Option.getOrElse(
    Option.flatMap(kid(tree, "category"), (categoryElement) =>
      attr(categoryElement, "citation-format"),
    ),
    () => "author-date",
  );
  const updated = attr(tree, "updated");
  const summary = Option.flatMap(kid(tree, "summary"), textOf);
  const independentParent = Option.flatMap(
    Array.findFirst(kids(tree, "link"), (link) =>
      Option.contains(attr(link, "rel"), "independent-parent"),
    ),
    (link) => attr(link, "href"),
  );
  return {
    id,
    title,
    category,
    ...prop("updated", updated),
    ...prop("summary", summary),
    ...prop("independentParent", independentParent),
  };
};

/**
 * Parses a decoded `<style>` element tree into a {@link CslStyleAst}, or
 * `Option.none()` when the root is not a `<style>` element. Total: unknown
 * elements are skipped and missing attributes take their defaults.
 *
 * @since 0.8.0
 */
export const styleAstOf = (root: XmlTree): Option.Option<CslStyleAst> =>
  root.name !== "style" ? Option.none() : Option.some(styleFromRoot(root));

/** Parses a decoded `<style>` root element tree into a {@link CslStyleAst} (total: the root is checked by the caller).  *
 * @since 0.8.0
 */
export const styleFromRoot = (root: XmlTree): CslStyleAst => {
  const info = Option.getOrElse(Option.map(kid(root, "info"), infoOf), () => ({
    id: "",
    title: "",
    category: "author-date",
  }));
  const macros = HashMap.fromIterable(
    Array.getSomes(
      Array.map(kids(root, "macro"), (macro): Option.Option<readonly [string, CslMacro]> =>
        Option.map(
          attr(macro, "name"),
          (name) => [name, { name, nodes: renderNodesOf(macro.children) }] as const,
        ),
      ),
    ),
  );
  return {
    info,
    macros,
    citation: Option.getOrElse(Option.map(kid(root, "citation"), sectionOf), () => ({})),
    bibliography: Option.getOrElse(Option.map(kid(root, "bibliography"), sectionOf), () => ({})),
  };
};
