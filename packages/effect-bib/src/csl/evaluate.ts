/**
 * The CSL evaluator: renders a parsed style's layout nodes against a
 * {@link BiblioRecord} to rich text. Name formatting (initialisation,
 * particles, `et-al-min` / `use-first`, `and`), date and number formatting,
 * `text-case` (title and sentence case, respecting `nocase`), `strip-periods`,
 * punctuation-in-quote, affixes and delimiters, and group suppression (a group
 * whose children all render empty produces nothing, affixes included).
 * Pure and deterministic: a function of `(record, style AST, locale)`.
 *
 * @module effect-bib/csl/evaluate
 * @since 0.8.0
 */

import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import {
  type BiblioRecord,
  type CslDate,
  CslDate as CslDateSchema,
  type CslName,
  CslName as CslNameSchema,
  yearOf,
} from "../Record.ts";
import { authorYearTitleSortKey, familyName, givenInitials, sortFamily } from "../render/format.ts";
import { parseCslMarkup, stripCslMarkup } from "../render/markup.ts";
import { concat, isBlank, text, type RichText, toPlainText } from "../render/rich.ts";
import type {
  CslAffixes,
  CslCondition,
  CslDateNode,
  CslLabelNode,
  CslLayout,
  CslMacro,
  CslNameOptions,
  CslNamesNode,
  CslNumberNode,
  CslRenderNode,
  CslTextCase,
  CslTextNode,
} from "./ast.ts";
import { CslLocale, type CslLocale as CslLocaleType } from "./locale.ts";

/**
 * The inputs one evaluation is threaded: the record, the locale, and the
 * style's macros.
 *
 * @since 0.8.0
 */
export interface CslEvalContext {
  readonly record: BiblioRecord;
  readonly locale: CslLocaleType;
  readonly macros: HashMap.HashMap<string, CslMacro>;
}

// ── Record variable access ────────────────────────────────────────────────

/**
 * The record's slots as a plain string-keyed map, decoded through Schema so
 * an arbitrary CSL variable name is read without a cast.
 */
const fieldsOf = (record: BiblioRecord): Option.Option<Readonly<Record<string, Schema.Json>>> =>
  Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Json))(record);

/** A text variable of the record, when present and non-blank.  *
 * @since 0.8.0
 */
const textVariable = (record: BiblioRecord, name: string): Option.Option<string> =>
  Option.flatMap(fieldsOf(record), (fields) =>
    Option.filter(Schema.decodeUnknownOption(Schema.String)(fields[name]), String.isNonEmpty),
  );

/** A name variable of the record, decoded total, when present. */
const namesVariable = (record: BiblioRecord, name: string): Option.Option<readonly CslName[]> =>
  Option.flatMap(fieldsOf(record), (fields) =>
    Schema.decodeUnknownOption(Schema.Array(CslNameSchema))(fields[name]),
  );

/** A date variable of the record, decoded total, when present. */
const dateVariable = (record: BiblioRecord, name: string): Option.Option<CslDate> =>
  Option.flatMap(fieldsOf(record), (fields) =>
    Schema.decodeUnknownOption(CslDateSchema)(fields[name]),
  );

/** Whether a variable is present (any non-empty value). */
const variablePresent = (record: BiblioRecord, name: string): boolean => {
  const raw = Option.flatMap(fieldsOf(record), (fields) => Option.fromNullishOr(fields[name]));
  if (Option.isNone(raw)) return false;
  const asString = Schema.decodeUnknownOption(Schema.String)(raw.value);
  if (Option.isSome(asString)) return String.isNonEmpty(asString.value);
  const asArray = Schema.decodeUnknownOption(Schema.Array(Schema.Unknown))(raw.value);
  if (Option.isSome(asArray)) return Array.isReadonlyArrayNonEmpty(asArray.value);
  return true;
};

/** Whether a text variable is present and numeric. */
const isNumericVariable = (record: BiblioRecord, name: string): boolean =>
  Option.exists(textVariable(record, name), (value) => /^-?\d+(\.\d+)?$/.test(value));

// ── Text transforms ───────────────────────────────────────────────────────

/** One text run under `capitalize-all` (each word's first letter uppercased, the rest kept). */
const titleCaseText = (value: string): string =>
  value.replace(
    /(^|[^\p{L}\p{N}])(\p{L})/gu,
    (_match, boundary: string, letter: string) => boundary + letter.toUpperCase(),
  );

/**
 * One text run under `sentence` / `capitalize-first`, given whether a cased
 * letter has been seen yet anywhere earlier in the rich text: the first
 * letter of the whole output is uppercased (and for `sentence` the rest
 * lowercased), the rest of the run follows.
 */
const leadCaseText = (
  value: string,
  seen: boolean,
  lowerRest: boolean,
): readonly [string, boolean] => {
  const match = /\p{L}/u.exec(value);
  if (match === null) return [lowerRest && seen ? value.toLowerCase() : value, seen];
  if (seen) return [lowerRest ? value.toLowerCase() : value, true];
  return [
    value.slice(0, match.index) +
      match[0].toUpperCase() +
      (lowerRest ? value.slice(match.index + 1).toLowerCase() : value.slice(match.index + 1)),
    true,
  ];
};

/**
 * Applies a CSL `text-case` to rich text, leaving `NoCase` spans (CSL's
 * `<span class="nocase">`) untouched. `sentence` and `capitalize-first`
 * see the whole output: its first cased letter is the one capitalised.
 *
 * @since 0.8.0
 */
const applyTextCase = (rich: RichText, textCase: CslTextCase): RichText => {
  if (textCase === "upper" || textCase === "lower") {
    const transform =
      textCase === "upper"
        ? (value: string) => value.toUpperCase()
        : (value: string) => value.toLowerCase();
    return Array.map(rich, (node) => {
      if (Predicate.isTagged(node, "Text")) return { _tag: "Text", text: transform(node.text) };
      if (Predicate.isTagged(node, "NoCase")) return node;
      return { ...node, children: applyTextCase(node.children, textCase) };
    });
  }
  if (textCase === "capitalize-all") {
    return Array.map(rich, (node) => {
      if (Predicate.isTagged(node, "Text")) return { _tag: "Text", text: titleCaseText(node.text) };
      if (Predicate.isTagged(node, "NoCase")) return node;
      return { ...node, children: applyTextCase(node.children, textCase) };
    });
  }
  const lowerRest = textCase === "sentence";
  const state = { seen: false };
  const walk = (nodes: RichText): RichText =>
    Array.map(nodes, (node) => {
      if (Predicate.isTagged(node, "Text")) {
        const [next, seen] = leadCaseText(node.text, state.seen, lowerRest);
        state.seen = seen;
        return { _tag: "Text" as const, text: next };
      }
      if (Predicate.isTagged(node, "NoCase")) {
        state.seen = true;
        return node;
      }
      return { ...node, children: walk(node.children) };
    });
  return walk(rich);
};

/**
 * Removes every period from rich text (CSL's `strip-periods`).
 *
 * @since 0.8.0
 */
const stripPeriodsRich = (rich: RichText): RichText =>
  Array.map(rich, (node) =>
    Predicate.isTagged(node, "Text")
      ? { _tag: "Text", text: node.text.replace(/\./g, "") }
      : { ...node, children: stripPeriodsRich(node.children) },
  );

/** Trailing sentence punctuation a punctuation-in-quote locale moves inside the closing quote. */
const TRAILING_PUNCTUATION = /([.,;:!?]+)(\s*)$/;

/** Splits rich text into its body and its trailing punctuation run. */
const splitTrailingPunctuation = (rich: RichText): readonly [RichText, string] => {
  const last = Array.last(rich);
  if (Option.isNone(last)) return [rich, ""];
  if (Predicate.isTagged(last.value, "Text")) {
    const match = TRAILING_PUNCTUATION.exec(last.value.text);
    if (match === null) return [rich, ""];
    const punctuation = match[1] ?? "";
    const rest = last.value.text.slice(0, match.index) + (match[2] ?? "");
    const body: RichText = String.isNonEmpty(rest)
      ? [...rich.slice(0, -1), { _tag: "Text", text: rest }]
      : rich.slice(0, -1);
    return [body, punctuation];
  }
  const [childBody, punctuation] = splitTrailingPunctuation(last.value.children);
  return [[...rich.slice(0, -1), { ...last.value, children: childBody }], punctuation];
};

/** Wraps rich text in the locale's quotation marks, honouring punctuation-in-quote. */
const wrapQuotes = (rich: RichText, locale: CslLocaleType): RichText => {
  if (isBlank(rich)) return rich;
  const open = Option.getOrElse(CslLocale.term(locale, "open-quote"), () => '"');
  const close = Option.getOrElse(CslLocale.term(locale, "close-quote"), () => '"');
  if (!locale.punctuationInQuote) return concat(text(open), rich, text(close));
  const [body, punctuation] = splitTrailingPunctuation(rich);
  return concat(text(open), body, text(punctuation + close));
};

// ── Affixes, delimiters, groups ───────────────────────────────────────────

/** The affix attributes of a render node (a `choose` has none). */
const affixesOf = (node: CslRenderNode): CslAffixes =>
  Predicate.isTagged(node, "Choose") ? {} : node;

/** The delimiter a node asks its enclosing group to use before it. */
const delimiterOf = (node: CslRenderNode): Option.Option<string> =>
  Option.fromNullishOr(affixesOf(node).delimiter);

/** Wraps non-blank content in the affixes' prefix / suffix. */
const applyAffixes = (affixes: CslAffixes, content: RichText): RichText => {
  if (isBlank(content)) return [];
  return concat(text(affixes.prefix ?? ""), content, text(affixes.suffix ?? ""));
};

/** Renders one node, affixes included; `None` when it renders nothing. */
const renderNodeOpt = (node: CslRenderNode, ctx: CslEvalContext): Option.Option<RichText> =>
  Option.map(contentOf(node, ctx), (content) => applyAffixes(affixesOf(node), content));

/** Joins rendered children with the group's delimiter (a child's own `delimiter` wins). */
const joinDelimited = (
  children: readonly CslRenderNode[],
  delimiter: Option.Option<string>,
  ctx: CslEvalContext,
): Option.Option<RichText> => {
  const parts = Array.getSomes(
    Array.map(children, (child) =>
      Option.map(renderNodeOpt(child, ctx), (rich) => ({ rich, delimiter: delimiterOf(child) })),
    ),
  );
  const present = Array.filter(parts, (part) => !isBlank(part.rich));
  const first = Array.head(present);
  if (Option.isNone(first)) return Option.none();
  const joined = Array.reduce(present.slice(1), first.value.rich, (acc, part) =>
    concat(
      acc,
      text(Option.getOrElse(part.delimiter, () => Option.getOrElse(delimiter, () => ""))),
      part.rich,
    ),
  );
  return Option.some(joined);
};

// ── Node content ──────────────────────────────────────────────────────────

const renderTextSource = (node: CslTextNode, ctx: CslEvalContext): Option.Option<RichText> => {
  const base = Option.firstSomeOf([
    node.source._tag === "Variable"
      ? Option.map(textVariable(ctx.record, node.source.variable), parseCslMarkup)
      : Option.none(),
    node.source._tag === "Macro"
      ? Option.map(HashMap.get(ctx.macros, node.source.name), (macro) =>
          renderNodes(macro.nodes, ctx),
        )
      : Option.none(),
    node.source._tag === "Term"
      ? Option.map(CslLocale.term(ctx.locale, node.source.term), text)
      : Option.none(),
    node.source._tag === "Value" ? Option.some(text(node.source.value)) : Option.none(),
  ]);
  return Option.map(base, (rich) => {
    let out = rich;
    if (node.stripPeriods === true) out = stripPeriodsRich(out);
    if (node.textCase !== undefined) out = applyTextCase(out, node.textCase);
    if (node.quotes === true) out = wrapQuotes(out, ctx.locale);
    return out;
  });
};

/** A number variable formatted per the node's `form` (ordinals via the locale). */
const formatNumber = (value: string, form: string, locale: CslLocaleType): string => {
  const int = Number.parseInt(value, 10);
  if (form === "ordinal" || form === "short-ordinal") {
    if (Number.isSafeInteger(int) && int >= 1 && int <= 10) {
      const suffix = CslLocale.term(locale, `ordinal-${globalThis.String(int).padStart(2, "0")}`);
      if (Option.isSome(suffix)) return `${int}${suffix.value}`;
    }
    return Option.match(CslLocale.term(locale, "ordinal"), {
      onNone: () => value,
      onSome: (suffix) => `${value}${suffix}`,
    });
  }
  if (form === "long-ordinal") {
    if (Number.isSafeInteger(int) && int >= 1 && int <= 10) {
      const word = CslLocale.term(
        locale,
        `long-ordinal-${globalThis.String(int).padStart(2, "0")}`,
      );
      if (Option.isSome(word)) return word.value;
    }
    return value;
  }
  return value;
};

const renderNumber = (node: CslNumberNode, ctx: CslEvalContext): Option.Option<RichText> =>
  Option.map(textVariable(ctx.record, node.variable), (value) =>
    text(formatNumber(value, node.form ?? "numeric", ctx.locale)),
  );

/** One date part's text: year, month (locale month names per form) or day. */
const datePartText = (
  name: "year" | "month" | "day",
  form: Option.Option<string>,
  values: readonly number[],
  locale: CslLocaleType,
): Option.Option<string> => {
  if (name === "year") {
    const year = Array.head(values);
    return Option.map(year, (value) => globalThis.String(value));
  }
  if (name === "month") {
    const month = values[1];
    if (month === undefined) return Option.none();
    const formValue = Option.getOrElse(form, () => "long");
    if (formValue === "long") {
      return Option.orElse(
        CslLocale.term(locale, `month-${globalThis.String(month).padStart(2, "0")}`, {
          form: "long",
        }),
        () => Option.some(globalThis.String(month)),
      );
    }
    if (formValue === "short") {
      return Option.orElse(
        CslLocale.term(locale, `month-${globalThis.String(month).padStart(2, "0")}`, {
          form: "short",
        }),
        () => Option.some(globalThis.String(month)),
      );
    }
    return Option.some(globalThis.String(month).padStart(2, "0"));
  }
  const day = values[2];
  if (day === undefined) return Option.none();
  const formValue = Option.getOrElse(form, () => "");
  return Option.some(
    formValue.startsWith("numeric")
      ? globalThis.String(day).padStart(2, "0")
      : globalThis.String(day),
  );
};

const renderDate = (node: CslDateNode, ctx: CslEvalContext): Option.Option<RichText> => {
  const date = dateVariable(ctx.record, node.variable);
  if (Option.isNone(date)) return Option.none();
  const value = date.value;
  const form = node.form ?? "long";
  if (form === "text") return Option.map(Option.fromNullishOr(value.literal), text);
  const dateParts = value["date-parts"] ?? [];
  const first = Option.getOrElse(Array.head(dateParts), () => [] as const);
  if (Array.isReadonlyArrayEmpty(dateParts))
    return Option.map(Option.fromNullishOr(value.literal), text);
  const parts: ReadonlyArray<{ name: "year" | "month" | "day"; form?: string }> =
    node.dateParts !== undefined && Array.isReadonlyArrayNonEmpty(node.dateParts)
      ? node.dateParts
      : form === "numeric"
        ? [
            { name: "month", form: "numeric-leading-zero" },
            { name: "day", form: "numeric-leading-zero" },
            { name: "year" },
          ]
        : form === "short"
          ? [{ name: "month", form: "short" }, { name: "day" }, { name: "year" }]
          : [{ name: "month", form: "long" }, { name: "day" }, { name: "year" }];
  const numeric = form === "numeric";
  const rendered = Array.getSomes(
    Array.map(parts, (part) =>
      Option.map(
        datePartText(part.name, Option.fromNullishOr(part.form), first, ctx.locale),
        (partText) => ({
          name: part.name,
          text: partText,
        }),
      ),
    ),
  );
  if (Array.isReadonlyArrayEmpty(rendered)) return Option.none();
  const circa =
    value.circa !== undefined && value.circa !== false && value.circa !== "false"
      ? Option.map(CslLocale.term(ctx.locale, "circa", { form: "short" }), (term) => `${term} `)
      : Option.none();
  const body = Array.reduce(
    rendered,
    Option.getOrElse(circa, () => ""),
    (acc, part, index) => {
      if (index === 0) return acc + part.text;
      const previous = rendered[index - 1];
      const separator =
        !numeric && part.name === "year" && previous?.name === "day" ? ", " : numeric ? "/" : " ";
      return acc + separator + part.text;
    },
  );
  return Option.some(text(body));
};

/** One name under the `cs:name` options. */
/** The given-name part of one name: initialised when the style asks, else as written. */
const givenPartOf = (name: CslName, options: CslNameOptions): string => {
  if (name.given === undefined) return "";
  if (options.initializeWith === undefined) return name.given;
  return givenInitials(name.given, {
    periods: options.initializeWith.includes("."),
    spaced: options.initializeWith.includes(" "),
  });
};

/** One name assembled family-first or given-first. */
const joinNameParts = (
  family: string,
  given: string,
  familyFirst: boolean,
  separator: string,
): string => {
  if (String.isNonEmpty(given)) {
    return familyFirst ? `${family}${separator}${given}` : `${given} ${family}`;
  }
  return family;
};

const formatOneName = (name: CslName, options: CslNameOptions, isFirst: boolean): string => {
  if (name.literal !== undefined) return name.literal;
  const family = familyName(name);
  if ((options.form ?? "long") === "short") return family;
  const familyFirst =
    options.nameAsSortOrder === "all" || (options.nameAsSortOrder === "first" && isFirst);
  const base = joinNameParts(
    family,
    givenPartOf(name, options),
    familyFirst,
    options.sortSeparator ?? ", ",
  );
  if (name.suffix === undefined) return base;
  return familyFirst ? `${base}, ${name.suffix}` : `${base} ${name.suffix}`;
};

/** A name list under the `cs:names` node, with `et-al` elision and the `and` joiner. */
/** The elided list: the first `useFirst` names, then the et-al term. */
const elidedNames = (
  names: readonly CslName[],
  options: CslNameOptions,
  delimiter: string,
  etAlTerm: Option.Option<string>,
  locale: CslLocaleType,
): RichText => {
  const shown = names.slice(0, options.useFirst ?? 1);
  const head = shown
    .map((name, index) => formatOneName(name, options, index === 0))
    .join(delimiter);
  const term = Option.orElse(etAlTerm, () => CslLocale.term(locale, "et-al"));
  return text(`${head}${delimiter}${Option.getOrElse(term, () => "et al.")}`);
};

/** The joiner before the last name: the `and` term / symbol, else the delimiter. */
const lastJoinerOf = (
  options: CslNameOptions,
  delimiter: string,
  locale: CslLocaleType,
): string => {
  if (options.and === undefined) return delimiter;
  const andText =
    options.and === "text"
      ? Option.getOrElse(CslLocale.term(locale, "and"), () => "&")
      : options.and === "symbol"
        ? "&"
        : options.and;
  const leading = options.delimiterPrecedesLast === "never" ? "" : delimiter;
  const trailing = options.and === "text" || options.and === "symbol" ? " " : "";
  return `${leading}${andText}${trailing}`;
};

const formatNames = (
  names: readonly CslName[],
  node: CslNamesNode,
  locale: CslLocaleType,
): RichText => {
  const options = node.name;
  if ((options.form ?? "long") === "count") return text(globalThis.String(names.length));
  const delimiter = options.delimiter ?? ", ";
  if (options.etAlMin !== undefined && names.length >= options.etAlMin) {
    return elidedNames(
      names,
      options,
      delimiter,
      node.etAlTerm !== undefined ? CslLocale.term(locale, node.etAlTerm) : Option.none(),
      locale,
    );
  }
  const rendered = names.map((name, index) => formatOneName(name, options, index === 0));
  const head = rendered.slice(0, -1);
  if (Array.isReadonlyArrayEmpty(head)) return text(rendered[0] ?? "");
  return text(
    `${head.join(delimiter)}${lastJoinerOf(options, delimiter, locale)}${rendered[rendered.length - 1] ?? ""}`,
  );
};

const renderNames = (node: CslNamesNode, ctx: CslEvalContext): Option.Option<RichText> => {
  const names = Option.flatMap(namesVariable(ctx.record, node.variable), (value) =>
    Array.isReadonlyArrayNonEmpty(value) ? Option.some(value) : Option.none(),
  );
  if (Option.isNone(names)) {
    return node.substitute !== undefined
      ? Option.some(renderNodes(node.substitute, ctx))
      : Option.none();
  }
  return Option.some(formatNames(names.value, node, ctx.locale));
};

const renderLabel = (node: CslLabelNode, ctx: CslEvalContext): Option.Option<RichText> =>
  Option.map(textVariable(ctx.record, node.variable), (value) => {
    const plural =
      node.plural === "always"
        ? "multiple"
        : node.plural === "never"
          ? "single"
          : /[-–]/.test(value)
            ? "multiple"
            : "single";
    const term = CslLocale.term(ctx.locale, node.variable, {
      form: node.form === "short" ? "short" : "long",
      plural,
    });
    let rich = parseCslMarkup(value);
    if (node.stripPeriods === true) rich = stripPeriodsRich(rich);
    if (node.textCase !== undefined) rich = applyTextCase(rich, node.textCase);
    return Option.match(term, {
      onNone: () => rich,
      onSome: (termText) => concat(text(`${termText} `), rich),
    });
  });

/** Whether an `if` / `else-if` condition holds for the record. */
const conditionMatches = (condition: CslCondition, record: BiblioRecord): boolean => {
  const tests: boolean[] = [];
  if (condition.types !== undefined) tests.push(condition.types.includes(record.type));
  if (condition.variables !== undefined) {
    tests.push(Array.some(condition.variables, (variable) => variablePresent(record, variable)));
  }
  if (condition.isNumeric !== undefined) {
    tests.push(Array.every(condition.isNumeric, (variable) => isNumericVariable(record, variable)));
  }
  if (Array.isReadonlyArrayEmpty(tests)) return false;
  if (condition.match === "any") return Array.some(tests, (test) => test);
  if (condition.match === "none") return !Array.some(tests, (test) => test);
  return Array.every(tests, (test) => test);
};

const contentOf = (node: CslRenderNode, ctx: CslEvalContext): Option.Option<RichText> =>
  Match.value(node).pipe(
    Match.when({ _tag: "Text" }, (textNode) => renderTextSource(textNode, ctx)),
    Match.when({ _tag: "Number" }, (numberNode) => renderNumber(numberNode, ctx)),
    Match.when({ _tag: "Date" }, (dateNode) => renderDate(dateNode, ctx)),
    Match.when({ _tag: "Names" }, (namesNode) => renderNames(namesNode, ctx)),
    Match.when({ _tag: "Label" }, (labelNode) => renderLabel(labelNode, ctx)),
    Match.when({ _tag: "Group" }, (groupNode) =>
      joinDelimited(groupNode.children, Option.fromNullishOr(groupNode.delimiter), ctx),
    ),
    Match.when({ _tag: "Choose" }, (chooseNode) => {
      const found = Array.findFirst(chooseNode.branches, (candidate) =>
        conditionMatches(candidate.condition, ctx.record),
      );
      const nodes = Option.getOrElse(
        Option.flatMap(found, (matched) => Option.some(matched.nodes)),
        () => chooseNode.elseNodes,
      );
      return nodes !== undefined ? Option.some(renderNodes(nodes, ctx)) : Option.none();
    }),
    Match.exhaustive,
  );

/**
 * Renders a sequence of nodes (a macro body, a choose branch) to rich text,
 * dropping the ones that render empty.
 *
 * @since 0.8.0
 */
const renderNodes = (nodes: readonly CslRenderNode[], ctx: CslEvalContext): RichText =>
  Array.flatten(
    Array.map(nodes, (node) => Option.getOrElse(renderNodeOpt(node, ctx), () => [] as const)),
  );

/**
 * Renders a `cs:layout` to rich text: its nodes joined by the layout's
 * delimiter (a node's own `delimiter` wins), wrapped in the layout's affixes.
 *
 * @since 0.8.0
 */
export const renderLayout = (layout: CslLayout, ctx: CslEvalContext): RichText =>
  Option.match(joinDelimited(layout.nodes, Option.fromNullishOr(layout.delimiter), ctx), {
    onNone: () => [] as const,
    onSome: (content) => applyAffixes(layout, content),
  });

/** A macro's plain-text rendering, for sort keys.  *
 * @since 0.8.0
 */
export const macroPlainText = (name: string, ctx: CslEvalContext): Option.Option<string> =>
  Option.map(HashMap.get(ctx.macros, name), (macro) => toPlainText(renderNodes(macro.nodes, ctx)));

/** A sort-variable's plain value: text stripped of markup, names by family, dates by year.  *
 * @since 0.8.0
 */
export const sortVariableText = (record: BiblioRecord, variable: string): string => {
  const raw = Option.flatMap(fieldsOf(record), (fields) => Option.fromNullishOr(fields[variable]));
  const asString = Option.flatMap(raw, (value) => Schema.decodeUnknownOption(Schema.String)(value));
  if (Option.isSome(asString)) return stripCslMarkup(asString.value).toLowerCase();
  const names = Option.flatMap(raw, (value) =>
    Schema.decodeUnknownOption(Schema.Array(CslNameSchema))(value),
  );
  if (Option.isSome(names) && Array.isReadonlyArrayNonEmpty(names.value)) {
    return Array.map(names.value, sortFamily).join(" ").toLowerCase();
  }
  const date = Option.flatMap(raw, (value) => Schema.decodeUnknownOption(CslDateSchema)(value));
  if (Option.isSome(date)) {
    return Option.getOrElse(yearOf(date.value), () => 0)
      .toString()
      .padStart(6, "0");
  }
  return "";
};

/** The record's default sort key (no `cs:sort`): author family, year, title.  *
 * @since 0.8.0
 */
export const defaultSortKey = (record: BiblioRecord): string => authorYearTitleSortKey(record);
