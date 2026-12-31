/**
 * The CSL evaluator: renders a style's nodes for one item. It walks the
 * nodes in order, because what one renders can change a later one: a variable
 * that stood in for missing names isn't rendered again, and only the first
 * year takes a year suffix.
 *
 * @module effect-bib/csl/evaluate
 * @since 0.8.0
 */

import { constant } from "effect/Function";
import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Match from "effect/Match";
import * as MutableHashSet from "effect/MutableHashSet";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { CslDate, type CslJsonItem, CslName } from "../Record.ts";
import type { CitePosition } from "../render/types.ts";
import type {
  CslChooseNode,
  CslDateNode,
  CslGroupNode,
  CslInline,
  CslLabelOptions,
  CslNameOptions,
  CslNamesNode,
  CslNumberNode,
  CslRenderNode,
  CslStyleAst,
  CslTest,
  CslTextNode,
} from "./ast.ts";
import { renderDate, shownParts, sortableDate, spanOf } from "./dates.ts";
import { CslLocale, type CslLocale as Locale, type CslTermForm } from "./locale.ts";
import {
  eachName,
  joinNames,
  type NameDistinction,
  nameStyleOf,
  noDistinction,
  type NameStyle,
  shownNames,
} from "./names.ts";
import {
  eachNumber,
  genderOf,
  isNumeric,
  isSeveral,
  longOrdinal,
  ordinal,
  pageRanges,
  roman,
} from "./numbers.ts";
import {
  affixed,
  formatted,
  fromField,
  isEmpty,
  joined,
  mapText,
  type Output,
  plainText,
  text,
} from "./output.ts";
import type { CslTextCase } from "./shared.ts";
import { applyTextCase } from "./text-case.ts";

/**
 * What a cite adds to its item, or a bibliography to its entry.
 *
 * @since 0.9.0
 */
export interface CiteContext {
  readonly locator?: string;
  readonly label?: string;
  readonly position?: CitePosition;
  readonly isNearNote?: boolean;
  readonly citationNumber?: number;
  readonly firstNote?: number;
  readonly yearSuffix?: string;
  /** Whether names and year suffixes couldn't tell the cite from another's. */
  readonly isAmbiguous?: boolean;
  readonly distinction?: NameDistinction;
  /** Leaves the first names out, as they are the cite before's or in the prose. */
  readonly withoutNames?: boolean;
}

/**
 * What every item of a section is rendered with.
 *
 * @since 0.9.0
 */
export interface SectionContext {
  readonly ast: CslStyleAst;
  readonly locale: Locale;
  readonly names: CslNameOptions;
  readonly namesDelimiter: string;
  /** Whether the style puts the year suffix itself, not after the year. */
  readonly placesYearSuffix: boolean;
}

interface Scope extends SectionContext {
  readonly item: CslJsonItem;
  readonly cite: CiteContext;
  readonly sortNames: Option.Option<CslNameOptions>;
  readonly state: State;
  readonly depth: number;
}

/** What rendering an item changes as it goes. */
interface State {
  /** Variables that stood in for names, which aren't rendered again. */
  readonly spent: MutableHashSet.MutableHashSet<string>;
  hasNames: boolean;
  isSubstituting: boolean;
  hasSuffix: boolean;
  /** How many more nodes may render, so that macros can't grow without end. */
  budget: number;
}

/** Macros nest a few deep in real styles. */
const MAX_DEPTH = 64;
const MAX_NODES = 50_000;

/** What a node rendered, and whether it read variables and any had a value. */
interface Rendered {
  readonly output: Output;
  readonly reads: boolean;
  readonly hasValue: boolean;
}

const nothing: Rendered = { output: [], reads: false, hasValue: false };
const unset: Rendered = { output: [], reads: true, hasValue: false };
const value = (output: Output): Rendered => ({ output, reads: true, hasValue: !isEmpty(output) });

// ── Variables ─────────────────────────────────────────────────────────────

const decodeNames = Schema.decodeUnknownOption(Schema.Array(CslName));
const decodeDate = Schema.decodeUnknownOption(CslDate);
const decodeText = Schema.decodeUnknownOption(Schema.Union([Schema.String, Schema.Finite]));

/** Another name some records, and older styles, have for a variable. */
const ALIASES = HashMap.make(
  ["event", "event-title"],
  ["event-title", "event"],
  ["title-short", "shortTitle"],
);
const NAMES_IN = { "short-container": ["container-title-short", "journalAbbreviation"] } as const;

const NUMBERS = HashSet.fromIterable([
  "chapter-number",
  "citation-number",
  "collection-number",
  "edition",
  "first-reference-note-number",
  "issue",
  "locator",
  "number",
  "number-of-pages",
  "number-of-volumes",
  "page",
  "page-first",
  "part-number",
  "printing-number",
  "section",
  "supplement-number",
  "version",
  "volume",
]);

const fromItem = (item: CslJsonItem, name: string): Option.Option<string> =>
  Option.filter(
    Option.map(decodeText(item[name]), (found) => `${found}`),
    String.isNonEmpty,
  );

const fromCite = (cite: CiteContext, name: string): Option.Option<string> => {
  const found = Match.value(name).pipe(
    Match.when("locator", () => cite.locator),
    Match.when("citation-number", () => cite.citationNumber),
    Match.when("first-reference-note-number", () => cite.firstNote),
    Match.when("year-suffix", () => cite.yearSuffix),
    Match.orElse(() => undefined),
  );
  return Option.map(Option.fromNullishOr(found), (each) => `${each}`);
};

/** A label such as `Asth95` made of the names and the year, for a record without its own. */
const citationLabel = (item: CslJsonItem): Option.Option<string> => {
  const names = Option.firstSomeOf(
    Array.map(["author", "editor", "translator"], (name) =>
      Option.filter(decodeNames(item[name]), Array.isReadonlyArrayNonEmpty),
    ),
  );
  return Option.map(names, (all) => {
    const letters = all.length === 1 ? 4 : all.length === 2 ? 2 : all.length === 3 ? 1 : 1;
    const family = Array.join(
      Array.map(all.slice(0, 4), (name) =>
        (name.family ?? name.literal ?? "").replace(/^\p{Ll}+\s+/u, "").slice(0, letters),
      ),
      "",
    );
    const year = Option.match(Option.flatMap(decodeDate(item["issued"]), spanOf), {
      onNone: constant(""),
      onSome: ({ from }) => `${from.year}`.slice(-2),
    });
    return `${family}${year}`;
  });
};

/** A text variable, from the cite or the item. */
const textVariable = (scope: Pick<Scope, "item" | "cite">, name: string): Option.Option<string> => {
  const { item, cite } = scope;
  if (name === "page-first") {
    return Option.orElse(fromItem(item, name), () =>
      Option.map(fromItem(item, "page"), (page) => page.replace(/\s*[-–—,&].*$/, "")),
    );
  }
  if (name === "citation-label") {
    return Option.orElse(fromItem(item, name), () => citationLabel(item));
  }
  return Option.firstSomeOf([
    fromCite(cite, name),
    fromItem(item, name),
    Option.flatMap(HashMap.get(ALIASES, name), (alias) => fromItem(item, alias)),
  ]);
};

const shortVariable = (scope: Scope, name: string): Option.Option<string> =>
  Option.firstSomeOf(
    Array.map(
      [...(name === "container-title" ? NAMES_IN["short-container"] : []), `${name}-short`, name],
      (each) => textVariable(scope, each),
    ),
  );

/** The term a locator counts: `sub verbo` is `sub-verbo` to a locale. */
const labelOf = ({ label = "page" }: CiteContext): string => label.replace(/ /g, "-");

const isEnglish = ({ item, locale }: Pick<Scope, "item" | "locale">): boolean =>
  Option.match(fromItem(item, "language"), {
    onNone: () => locale.id.startsWith("en"),
    onSome: (language) => /^en(?:-|_|$)/i.test(language) || /^english$/i.test(language),
  });

const cased = (scope: Scope, output: Output, textCase?: CslTextCase): Output =>
  textCase === undefined ? output : applyTextCase(output, textCase, isEnglish(scope));

const withoutPeriods = (output: Output): Output =>
  mapText(output, (each) => each.replaceAll(".", ""));

/** A node's own formatting and affixes around what it rendered. */
const dressed = (node: CslInline, output: Output): Output => {
  const whole = affixed(node, formatted(node, output));
  return node.display === undefined || isEmpty(whole)
    ? whole
    : [{ kind: "display", display: node.display, children: whole }];
};

// ── Text, numbers and labels ──────────────────────────────────────────────

const termForm = (form?: string): CslTermForm =>
  form === "short" || form === "verb" || form === "verb-short" || form === "symbol" ? form : "long";

const rangeDelimiter = (locale: Locale): string =>
  Option.getOrElse(CslLocale.term(locale, "page-range-delimiter"), constant("–"));

/** The words a locale joins the last of a list with. */
const andTerms = (locale: Locale): readonly string[] =>
  Array.filter(
    [
      "and",
      "et",
      ...Array.getSomes([
        CslLocale.term(locale, "and"),
        CslLocale.term(locale, "and", { form: "symbol" }),
      ]),
    ],
    String.isNonEmpty,
  );

/** `&` in a locator as the locale writes it. */
const withSymbol = (found: string, locale: Locale): string =>
  Option.match(CslLocale.term(locale, "and", { form: "symbol" }), {
    onNone: constant(found),
    onSome: (symbol) => found.replaceAll("&", symbol),
  });

/** A variable whose value is a number, or numbers, as text. */
const numberText = (scope: Scope, name: string, found: string): string => {
  const { ast, locale } = scope;
  const isPage = name === "page" || (name === "locator" && labelOf(scope.cite) === "page");
  if (isPage) {
    const pages = name === "locator" ? withSymbol(found, locale) : found;
    return pageRanges(pages, Option.fromNullishOr(ast.pageRangeFormat), rangeDelimiter(locale));
  }
  return isNumeric(found) || name === "locator"
    ? pageRanges(found, Option.none(), "–")
    : found.replaceAll(globalThis.String.raw`\-`, "-");
};

const renderVariable = (scope: Scope, name: string, form?: string): Rendered => {
  if (MutableHashSet.has(scope.state.spent, name)) return unset;
  const found = form === "short" ? shortVariable(scope, name) : textVariable(scope, name);
  if (name === "year-suffix" && Option.isSome(found)) {
    return value([{ kind: "mark", mark: "year-suffix", children: text(found.value) }]);
  }
  if (name === "citation-label" && Option.isSome(found)) {
    const suffix = text(scope.cite.yearSuffix ?? "");
    return value([
      ...text(found.value),
      ...(isEmpty(suffix)
        ? []
        : [{ kind: "mark", mark: "year-suffix", children: suffix } as const]),
    ]);
  }
  return Option.match(found, {
    onNone: () => (name === "year-suffix" ? nothing : unset),
    onSome: (each) =>
      value(
        HashSet.has(NUMBERS, name) ? fromField(numberText(scope, name, each)) : fromField(each),
      ),
  });
};

/** What a group or a macro shows: without any of its variables, its terms go too. */
const unlessUnset = (rendered: Rendered): Rendered =>
  rendered.reads && !rendered.hasValue ? { ...rendered, output: [] } : rendered;

const renderSource = (node: CslTextNode, scope: Scope): Rendered =>
  Match.value(node.source).pipe(
    Match.tagsExhaustive({
      Variable: ({ variable, form }) => renderVariable(scope, variable, form),
      Macro: ({ name }) =>
        Option.match(HashMap.get(scope.ast.macros, name), {
          onNone: () => nothing,
          onSome: (nodes) =>
            unlessUnset(renderNodes(nodes, { ...scope, depth: scope.depth + 1 }, "")),
        }),
      Term: ({ term, form, plural }): Rendered => ({
        // "n.d." says something of the item, so a group with nothing else keeps it.
        ...(term === "no date" ? { reads: true, hasValue: true } : nothing),
        output: Option.toArray(
          Option.map(
            CslLocale.term(scope.locale, term, { form: termForm(form), plural: plural ?? false }),
            (found) => ({ kind: "mark", mark: "term", children: text(found) }) as const,
          ),
        ),
      }),
      Value: (source): Rendered => ({ ...nothing, output: fromField(source.value) }),
    }),
  );

const renderText = (node: CslTextNode, scope: Scope): Rendered => {
  const rendered = renderSource(node, scope);
  const periods = node.stripPeriods === true ? withoutPeriods(rendered.output) : rendered.output;
  const inCase = cased(scope, periods, node.textCase);
  const output: Output =
    node.quotes === true && !isEmpty(inCase) ? [{ kind: "quote", children: inCase }] : inCase;
  return { ...rendered, output: dressed(node, output) };
};

const renderNumber = (node: CslNumberNode, scope: Scope): Rendered => {
  const found = MutableHashSet.has(scope.state.spent, node.variable)
    ? Option.none()
    : textVariable(scope, node.variable);
  return Option.match(found, {
    onNone: () => unset,
    onSome: (each) => {
      const gender = genderOf(scope.locale, node.variable);
      const format = (number: number): string => {
        if (node.form === "ordinal") return ordinal(number, gender, scope.locale);
        if (node.form === "long-ordinal") return longOrdinal(number, gender, scope.locale);
        return node.form === "roman" ? roman(number) : `${number}`;
      };
      const written = isNumeric(each)
        ? text(eachNumber(each, format).replace(/-/g, "–"))
        : fromField(each);
      return value(dressed(node, cased(scope, written, node.textCase)));
    },
  });
};

const labelOutput = (
  term: string,
  isPlural: boolean,
  options: CslLabelOptions,
  scope: Scope,
): Output => {
  const found = CslLocale.term(scope.locale, term, {
    form: termForm(options.form),
    plural: options.plural === "always" || (options.plural !== "never" && isPlural),
  });
  const written = Option.match(found, { onNone: constant([]), onSome: text });
  return dressed(
    options,
    cased(
      scope,
      options.stripPeriods === true ? withoutPeriods(written) : written,
      options.textCase,
    ),
  );
};

/** A label counts as reading its variable, but its term is no value by itself. */
const renderLabel = (
  node: CslLabelOptions & { readonly variable: string },
  scope: Scope,
): Rendered =>
  Option.match(textVariable(scope, node.variable), {
    onNone: () => nothing,
    onSome: (each) => {
      const ands = node.variable === "locator" ? andTerms(scope.locale) : [];
      const isCount = node.variable.startsWith("number-of-");
      const isPlural = isCount
        ? Number.parseInt(each, 10) !== 1
        : isSeveral(each) ||
          Array.some(ands, (and) => /\d,? /.test(each) && each.includes(` ${and} `));
      const term = node.variable === "locator" ? labelOf(scope.cite) : node.variable;
      return { ...nothing, output: labelOutput(term, isPlural, node, scope) };
    },
  });

// ── Dates and names ───────────────────────────────────────────────────────

const renderDateNode = (node: CslDateNode, scope: Scope): Rendered => {
  const date = MutableHashSet.has(scope.state.spent, node.variable)
    ? Option.none()
    : decodeDate(scope.item[node.variable]);
  if (Option.isNone(date)) return unset;
  const suffix =
    scope.state.hasSuffix || scope.placesYearSuffix
      ? Option.none()
      : Option.map(Option.fromNullishOr(scope.cite.yearSuffix), (each): Output => [
          { kind: "mark", mark: "year-suffix", children: text(each) },
        ]);
  if (Option.isSome(scope.sortNames)) {
    return value(text(sortableDate(date.value, shownParts(node, scope.locale))));
  }
  const written = renderDate(node, date.value, scope.locale, suffix);
  if (!isEmpty(written)) scope.state.hasSuffix = true;
  return value(dressed(node, cased(scope, written, node.textCase)));
};

const namesIn = (scope: Scope, variable: string): readonly CslName[] =>
  MutableHashSet.has(scope.state.spent, variable)
    ? []
    : Option.getOrElse(decodeNames(scope.item[variable]), constant([]));

/** A list of names as one string, the same for the same names. */
const namesKey = (names: readonly CslName[]): string =>
  Array.join(
    Array.map(names, (name) => `${name.family}|${name.given}|${name.literal}`),
    ";",
  );

/** The editors who are the translators too go in one list, if the locale has a term for them. */
const mergedRoles = (
  lists: ReadonlyArray<{ readonly variable: string; readonly names: readonly CslName[] }>,
  scope: Scope,
) => {
  const [first, second] = lists;
  const isBoth =
    lists.length === 2 &&
    first !== undefined &&
    second !== undefined &&
    Array.every(lists, ({ variable }) => variable === "editor" || variable === "translator") &&
    namesKey(first.names) === namesKey(second.names);
  const term = Array.findFirst(["editortranslator", "editor-translator"], (name) =>
    Option.exists(CslLocale.term(scope.locale, name), String.isNonEmpty),
  );
  return isBoth && Option.isSome(term) ? [{ ...first, variable: term.value }] : lists;
};

/** The list each variable of a names node renders, for a bibliography to compare. */
const renderNamesNode = (node: CslNamesNode, scope: Scope): Rendered => {
  const lists = mergedRoles(
    Array.filter(
      Array.map(node.variables, (variable) => ({ variable, names: namesIn(scope, variable) })),
      ({ names }) => Array.isReadonlyArrayNonEmpty(names),
    ),
    scope,
  );
  if (Array.isReadonlyArrayEmpty(lists)) return renderSubstitute(node, scope);
  if (scope.state.isSubstituting) {
    Array.forEach(node.variables, (name) => MutableHashSet.add(scope.state.spent, name));
  }
  const isFirst = !scope.state.hasNames;
  scope.state.hasNames = true;
  if (isFirst && scope.cite.withoutNames === true) {
    // The names are there, only not shown, so what depends on them stays.
    return { output: [], reads: true, hasValue: false };
  }
  const position = scope.cite.position ?? "first";
  const base = nameStyleOf(
    node,
    scope.names,
    {
      ast: scope.ast,
      locale: scope.locale,
      distinction: scope.cite.distinction ?? noDistinction,
      isSorting: Option.isSome(scope.sortNames),
    },
    position !== "first",
  );
  const style: NameStyle = {
    ...base,
    options: { ...base.options, ...Option.getOrElse(scope.sortNames, constant({})) },
  };
  if (style.options.form === "count") {
    const count = Array.reduce(
      lists,
      0,
      (total, { names }) => total + shownNames(names.length, style).shown,
    );
    return value(dressed(node, text(count === 0 ? "" : `${count}`)));
  }
  const isMarked = isFirst && lists.length === 1;
  const written = Array.map(lists, ({ variable, names }) => {
    const people = affixed(
      style.node,
      formatted(style.node, joinNames(eachName(names, style), names, style)),
    );
    const list: Output = isMarked ? [{ kind: "mark", mark: "names", children: people }] : people;
    const label =
      node.label === undefined || Option.isSome(scope.sortNames)
        ? []
        : labelOutput(variable, names.length > 1, node.label, scope);
    return { list, label };
  });
  const all = joined(
    Array.map(written, ({ list, label }) =>
      node.labelFirst ? [...label, ...list] : [...list, ...label],
    ),
    node.delimiter ?? scope.namesDelimiter,
  );
  return value(
    dressed(node, isFirst && !isMarked ? [{ kind: "mark", mark: "names", children: all }] : all),
  );
};

/** What stands in for names a record doesn't have: the first substitute that renders. */
const renderSubstitute = (node: CslNamesNode, scope: Scope): Rendered => {
  const attempt = (substitutes: readonly CslRenderNode[]): Rendered =>
    Option.match(Array.head(substitutes), {
      onNone: () => unset,
      onSome: (each) => {
        const isShort = Predicate.isTagged(each, "Names") && each.name === undefined;
        // `<names variable="editor"/>` takes everything from the names it is for.
        const full: CslRenderNode = isShort
          ? {
              ...each,
              ...(node.name !== undefined && { name: node.name }),
              ...(node.etAl !== undefined && { etAl: node.etAl }),
              ...(each.label === undefined && node.label !== undefined && { label: node.label }),
              labelFirst: node.labelFirst,
            }
          : each;
        const wasSubstituting = scope.state.isSubstituting;
        scope.state.isSubstituting = true;
        const rendered = renderNode(full, scope);
        scope.state.isSubstituting = wasSubstituting;
        if (isEmpty(rendered.output)) {
          return rendered.reads &&
            Predicate.isTagged(each, "Names") &&
            scope.cite.withoutNames === true &&
            scope.state.hasNames
            ? rendered
            : attempt(substitutes.slice(1));
        }
        Array.forEach(variablesOf(full, scope, 0), (name) =>
          MutableHashSet.add(scope.state.spent, name),
        );
        const isFirst = !scope.state.hasNames;
        scope.state.hasNames = true;
        if (isFirst && scope.cite.withoutNames === true) return unset;
        return {
          ...rendered,
          reads: true,
          hasValue: true,
          output: isFirst
            ? [{ kind: "mark", mark: "names", children: rendered.output }]
            : rendered.output,
        };
      },
    });
  const rendered = attempt(node.substitute);
  return { ...rendered, output: dressed(node, rendered.output) };
};

/** The variables a node that rendered took its text from. */
const variablesOf = (node: CslRenderNode, scope: Scope, depth: number): readonly string[] => {
  if (depth > MAX_DEPTH || scope.state.budget <= 0) return [];
  scope.state.budget -= 1;
  const inside = (nodes: readonly CslRenderNode[]) =>
    Array.flatMap(nodes, (each) => variablesOf(each, scope, depth + 1));
  return Match.value(node).pipe(
    Match.tagsExhaustive({
      Text: ({ source }) =>
        Predicate.isTagged(source, "Variable")
          ? [source.variable]
          : Predicate.isTagged(source, "Macro")
            ? inside(Option.getOrElse(HashMap.get(scope.ast.macros, source.name), constant([])))
            : [],
      Number: ({ variable }) => [variable],
      Date: ({ variable }) => [variable],
      Label: constant([]),
      Names: ({ variables }) => variables,
      Group: ({ children }) => inside(children),
      Choose: (choose) => inside(chosen(choose, scope)),
    }),
  );
};

// ── Groups and conditions ─────────────────────────────────────────────────

const renderNodes = (
  nodes: readonly CslRenderNode[],
  scope: Scope,
  delimiter: string,
): Rendered => {
  const all = Array.map(nodes, (node) => renderNode(node, scope, delimiter));
  return {
    output: joined(
      Array.map(all, ({ output }) => output),
      delimiter,
    ),
    reads: Array.some(all, ({ reads }) => reads),
    hasValue: Array.some(all, ({ hasValue }) => hasValue),
  };
};

const renderGroup = (node: CslGroupNode, scope: Scope): Rendered => {
  const inside = renderNodes(node.children, scope, node.delimiter ?? "");
  const output = dressed(node, unlessUnset(inside).output);
  return { output, reads: inside.reads, hasValue: inside.hasValue };
};

const POSITIONS = {
  first: ["first"],
  subsequent: ["subsequent"],
  ibid: ["ibid", "subsequent"],
  "ibid-with-locator": ["ibid-with-locator", "ibid", "subsequent"],
} as const satisfies Record<CitePosition, readonly string[]>;

const hasVariable = (scope: Scope, name: string): boolean =>
  Option.isSome(textVariable(scope, name)) ||
  Option.exists(decodeNames(scope.item[name]), Array.isReadonlyArrayNonEmpty) ||
  Option.exists(decodeDate(scope.item[name]), (date) => String.isNonEmpty(sortableDate(date)));

const holds = ({ kind, value: wanted }: CslTest, scope: Scope): boolean => {
  const { item, cite } = scope;
  const positions: readonly string[] = [
    ...(cite.position === undefined ? [] : POSITIONS[cite.position]),
    ...(cite.isNearNote === true ? ["near-note"] : []),
  ];
  return Match.value(kind).pipe(
    Match.when("type", () => item["type"] === wanted),
    Match.when("variable", () => hasVariable(scope, wanted)),
    Match.when("is-numeric", () => Option.exists(textVariable(scope, wanted), isNumeric)),
    Match.when("is-uncertain-date", () =>
      Option.exists(
        decodeDate(item[wanted]),
        ({ circa }) => circa !== undefined && circa !== false && circa !== "" && circa !== 0,
      ),
    ),
    Match.when(
      "locator",
      () => cite.locator !== undefined && labelOf(cite) === wanted.replace(/ /g, "-"),
    ),
    Match.when("position", () => Array.contains(positions, wanted)),
    Match.when("disambiguate", () => (cite.isAmbiguous ?? false) === (wanted === "true")),
    Match.exhaustive,
  );
};

const chosen = (node: CslChooseNode, scope: Scope): readonly CslRenderNode[] =>
  Option.match(
    Array.findFirst(node.branches, ({ condition: { tests, match } }) =>
      match === "all"
        ? Array.every(tests, (test) => holds(test, scope))
        : Array.some(tests, (test) => holds(test, scope)) === (match === "any"),
    ),
    { onNone: () => node.elseNodes, onSome: ({ nodes }) => nodes },
  );

/** One node. A `cs:choose` joins what it renders with the `delimiter` of the group it is in. */
const renderNode = (node: CslRenderNode, scope: Scope, delimiter = ""): Rendered => {
  if (scope.depth > MAX_DEPTH || scope.state.budget <= 0) return nothing;
  scope.state.budget -= 1;
  return Match.value(node).pipe(
    Match.tagsExhaustive({
      Text: (each) => renderText(each, scope),
      Number: (each) => renderNumber(each, scope),
      Date: (each) => renderDateNode(each, scope),
      Names: (each) => renderNamesNode(each, scope),
      Label: (each) => renderLabel(each, scope),
      Group: (each) => renderGroup(each, scope),
      Choose: (each) => renderNodes(chosen(each, scope), scope, delimiter),
    }),
  );
};

const scopeOf = (
  section: SectionContext,
  item: CslJsonItem,
  cite: CiteContext,
  sortNames: Option.Option<CslNameOptions>,
): Scope => ({
  ...section,
  item,
  cite,
  sortNames,
  depth: 0,
  state: {
    spent: MutableHashSet.empty(),
    hasNames: false,
    isSubstituting: false,
    hasSuffix: false,
    budget: MAX_NODES,
  },
});

/**
 * Each node of a layout for one item, those that render nothing left out.
 *
 * @since 0.9.0
 */
export const renderItem = (
  nodes: readonly CslRenderNode[],
  section: SectionContext,
  item: CslJsonItem,
  cite: CiteContext,
): readonly Output[] => {
  const scope = scopeOf(section, item, cite, Option.none());
  return Array.filter(
    Array.map(nodes, (node) => renderNode(node, scope).output),
    (output) => !isEmpty(output),
  );
};

/** How names are written to be sorted: every one family name first, in full. */
const sortable = (limits: CslNameOptions): CslNameOptions => ({
  ...limits,
  nameAsSortOrder: "all",
  sortSeparator: " ",
  delimiter: "  ",
});

/**
 * A macro's text for sorting.
 *
 * @since 0.9.0
 */
export const sortMacro = (
  name: string,
  limits: CslNameOptions,
  section: SectionContext,
  item: CslJsonItem,
  cite: CiteContext,
): string =>
  plainText(
    renderNodes(
      Option.getOrElse(HashMap.get(section.ast.macros, name), constant([])),
      scopeOf(section, item, cite, Option.some(sortable(limits))),
      "",
    ).output,
  );

/**
 * A variable's text for sorting.
 *
 * @since 0.9.0
 */
export const sortVariable = (
  name: string,
  limits: CslNameOptions,
  section: SectionContext,
  item: CslJsonItem,
  cite: CiteContext,
): string => {
  const names: CslNamesNode = {
    _tag: "Names",
    variables: [name],
    labelFirst: false,
    substitute: [],
  };
  const scope = scopeOf(section, item, cite, Option.some(sortable(limits)));
  return Option.firstSomeOf([
    Option.map(textVariable(scope, name), (found) => plainText(fromField(found))),
    Option.map(Option.filter(decodeNames(item[name]), Array.isReadonlyArrayNonEmpty), () =>
      plainText(renderNamesNode(names, scope).output),
    ),
    Option.map(decodeDate(item[name]), (date) => sortableDate(date)),
  ]).pipe(Option.getOrElse(() => ""));
};
