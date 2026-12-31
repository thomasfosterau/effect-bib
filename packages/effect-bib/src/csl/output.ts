/**
 * What the evaluator builds: a tree of text and formatting, before the last
 * pass over it. That pass (`finish`) needs the whole of a cite or an entry,
 * because it settles what happens where two parts meet: quotation marks nest,
 * punctuation doubles up or moves inside a quote, and spaces collapse.
 *
 * @module effect-bib/csl/output
 * @since 0.9.0
 */

import { constant } from "effect/Function";
import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Match from "effect/Match";
import * as MutableRef from "effect/MutableRef";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as String from "effect/String";
import { parseCslMarkup } from "../render/markup.ts";
import { type Display, type Inline, type RichText, type Styled } from "../render/rich.ts";
import { CslLocale, type CslLocale as Locale } from "./locale.ts";
import type { CslAffixes, CslFormatting } from "./shared.ts";

/**
 * What a later step looks for: a cite's first names, each of them, and its year suffix, and terms.
 *
 * @since 0.9.0
 */
export type Mark = "names" | "name" | "year-suffix" | "term";

/**
 * @since 0.9.0
 */
export type Out =
  | { readonly kind: "text"; readonly text: string }
  /** From a field's own markup, where italic inside italic is upright. */
  | { readonly kind: "markup"; readonly tag: Styled["_tag"]; readonly children: Output }
  | { readonly kind: "format"; readonly format: CslFormatting; readonly children: Output }
  | { readonly kind: "quote"; readonly children: Output }
  | {
      readonly kind: "display";
      readonly display: Display["display"];
      readonly children: Output;
    }
  | { readonly kind: "mark"; readonly mark: Mark; readonly children: Output };

/**
 * @since 0.9.0
 */
export type Output = readonly Out[];

/**
 * @since 0.9.0
 */
export const text = (value: string): Output =>
  String.isEmpty(value) ? [] : [{ kind: "text", text: value }];

/**
 * @since 0.9.0
 */
export const plainText = (output: Output): string =>
  Array.join(
    Array.map(output, (node) => (node.kind === "text" ? node.text : plainText(node.children))),
    "",
  );

/**
 * @since 0.9.0
 */
export const isEmpty = (output: Output): boolean => String.isEmpty(plainText(output));

/**
 * Changes each run of text, in order, whatever it is in.
 *
 * @since 0.9.0
 */
export const mapText = (output: Output, change: (value: string, node: Out) => string): Output =>
  Array.map(output, (node) =>
    node.kind === "text"
      ? { kind: "text", text: change(node.text, node) }
      : { ...node, children: mapText(node.children, change) },
  );

/**
 * The first part of `output` with a mark.
 *
 * @since 0.9.0
 */
export const marked = (output: Output, mark: Mark): Option.Option<Output> =>
  Option.firstSomeOf(
    Array.map(output, (node) =>
      node.kind === "text"
        ? Option.none()
        : node.kind === "mark" && node.mark === mark
          ? Option.some(node.children)
          : marked(node.children, mark),
    ),
  );

/**
 * `output` with its first part with a mark replaced.
 *
 * @since 0.9.0
 */
export const replaceMarked = (output: Output, mark: Mark, replacement: Output): Output => {
  const at = Array.findFirstIndex(
    output,
    (node) => node.kind !== "text" && Option.isSome(marked([node], mark)),
  );
  return Option.match(
    Option.flatMap(at, (index) => Array.get(output, index)),
    {
      onNone: () => output,
      onSome: (found) => {
        if (found.kind === "text") return output;
        const next: Out =
          found.kind === "mark" && found.mark === mark
            ? { ...found, children: replacement }
            : { ...found, children: replaceMarked(found.children, mark, replacement) };
        return Array.map(output, (node) => (node === found ? next : node));
      },
    },
  );
};

/**
 * How many names `output` shows, in its first names node.
 *
 * @since 0.9.0
 */
export const countNames = (output: Output): number =>
  Option.match(marked(output, "names"), {
    onNone: constant(0),
    onSome: (names) => {
      const found = Array.empty<Output>();
      mapMarked(names, "name", (each) => {
        found.push(each);
        return each;
      });
      return found.length;
    },
  });

/**
 * Changes every part of `output` with a mark, told which it is.
 *
 * @since 0.9.0
 */
export const mapMarked = (
  output: Output,
  mark: Mark,
  change: (children: Output, index: number) => Output,
): Output => {
  const next = MutableRef.make(0);
  const walk = (nodes: Output): Output =>
    Array.map(nodes, (node) =>
      node.kind === "text"
        ? node
        : {
            ...node,
            children:
              node.kind === "mark" && node.mark === mark
                ? change(node.children, MutableRef.getAndIncrement(next))
                : walk(node.children),
          },
    );
  return walk(output);
};

// ── Affixes and formatting ────────────────────────────────────────────────

const hasFormat = (format: CslFormatting): boolean =>
  format.fontStyle !== undefined ||
  format.fontVariant !== undefined ||
  format.fontWeight !== undefined ||
  format.verticalAlign !== undefined;

/**
 * @since 0.9.0
 */
export const formatted = (format: CslFormatting, children: Output): Output =>
  hasFormat(format) && !isEmpty(children)
    ? [
        {
          kind: "format",
          format: {
            ...(format.fontStyle !== undefined && { fontStyle: format.fontStyle }),
            ...(format.fontVariant !== undefined && { fontVariant: format.fontVariant }),
            ...(format.fontWeight !== undefined && { fontWeight: format.fontWeight }),
            ...(format.verticalAlign !== undefined && { verticalAlign: format.verticalAlign }),
          },
          children,
        },
      ]
    : children;

/**
 * @since 0.9.0
 */
export const affixed = (affixes: CslAffixes, children: Output): Output =>
  isEmpty(children)
    ? []
    : [...text(affixes.prefix ?? ""), ...children, ...text(affixes.suffix ?? "")];

/**
 * The parts that aren't empty, with `delimiter` between them.
 *
 * @since 0.9.0
 */
export const joined = (parts: readonly Output[], delimiter: string): Output =>
  Array.flatten(
    Array.intersperse(
      Array.filter(parts, (part) => !isEmpty(part)),
      text(delimiter),
    ),
  );

// ── Text from a record ────────────────────────────────────────────────────

const QUOTE = /["“”„«»]|(?<![\p{L}\p{N}])['‘](?=\S)|['’](?=[^\p{L}\p{N}]|$)/gu;

interface Quotes {
  readonly done: Output;
  readonly rest: string;
}

/** Text with its straight apostrophes curled. */
const curl = (part: string): Output => text(part.replace(/'/g, "’"));

/**
 * Text with each pair of quotation marks as a quote, whose marks the locale
 * and the nesting choose, and other straight apostrophes curled.
 */
const quotesIn = (value: string): Output => {
  const marks = Array.fromIterable(value.matchAll(QUOTE));
  const pairOf = (from: number, open: string): Option.Option<number> => {
    const isDouble = !/['‘’]/.test(open);
    return Option.map(
      Array.findFirst(marks, (mark) => {
        if (mark.index <= from) return false;
        const after = value.charAt(mark.index + 1);
        const before = value.charAt(mark.index - 1);
        return isDouble
          ? /["”“»]/.test(mark[0]) && !/[\s([]/.test(before)
          : /['’]/.test(mark[0]) && !/\s/.test(before) && !/[\p{L}\p{N}]/u.test(after);
      }),
      (mark) => mark.index,
    );
  };
  const step = ({ done, rest }: Quotes): Output => {
    const offset = value.length - rest.length;
    const open = Array.findFirst(
      marks,
      (mark) =>
        mark.index >= offset &&
        !/[\p{L}\p{N}]/u.test(value.charAt(mark.index - 1)) &&
        /\S/.test(value.charAt(mark.index + 1)) &&
        !/[”’»]/.test(mark[0]) &&
        Option.isSome(pairOf(mark.index, mark[0])),
    );
    return Option.match(open, {
      onNone: () => [...done, ...curl(rest)],
      onSome: (mark) => {
        const close = Option.getOrElse(pairOf(mark.index, mark[0]), constant(value.length));
        return step({
          done: [
            ...done,
            ...curl(value.slice(offset, mark.index)),
            { kind: "quote", children: quotesIn(value.slice(mark.index + 1, close)) },
          ],
          rest: value.slice(close + 1),
        });
      },
    });
  };
  return step({ done: [], rest: value });
};

const fromRich = (rich: RichText): Output =>
  Array.flatMap(rich, (node): Output => {
    if (Predicate.isTagged(node, "Text")) return quotesIn(node.text);
    if (Predicate.isTagged(node, "Link") || Predicate.isTagged(node, "Display")) {
      return fromRich(node.children);
    }
    return [{ kind: "markup", tag: node._tag, children: fromRich(node.children) }];
  });

/**
 * A text variable: its CSL markup, and its quotation marks.
 *
 * @since 0.9.0
 */
export const fromField = (value: string): Output => fromRich(parseCslMarkup(value));

// ── The last pass ─────────────────────────────────────────────────────────

/** A run of text to settle against its neighbours; quotation marks are apart. */
interface Leaf {
  text: string;
  readonly kind: "text" | "open" | "close";
}

type Settled =
  | Leaf
  | {
      readonly node: Exclude<Out, { readonly kind: "text" | "quote" }>;
      readonly children: readonly Settled[];
    };

const isLeaf = (node: Settled): node is Leaf => !Predicate.hasProperty(node, "node");

const quoteMark = (locale: Locale, name: string, fallback: string): string =>
  Option.getOrElse(CslLocale.term(locale, name), constant(fallback));

/** The tree with its texts as leaves, and quotation marks chosen by nesting. */
const leavesOf = (output: Output, locale: Locale, depth: number): readonly Settled[] =>
  Array.flatMap(output, (node): readonly Settled[] => {
    if (node.kind === "text") return [{ kind: "text", text: node.text }];
    if (node.kind !== "quote") return [{ node, children: leavesOf(node.children, locale, depth) }];
    const [open, close] =
      depth % 2 === 0
        ? [quoteMark(locale, "open-quote", "“"), quoteMark(locale, "close-quote", "”")]
        : [quoteMark(locale, "open-inner-quote", "‘"), quoteMark(locale, "close-inner-quote", "’")];
    return [
      { kind: "open", text: open },
      ...leavesOf(node.children, locale, depth + 1),
      { kind: "close", text: close },
    ];
  });

const flatten = (nodes: readonly Settled[]): readonly Leaf[] =>
  Array.flatMap(nodes, (node) => (isLeaf(node) ? [node] : flatten(node.children)));

/** What two punctuation marks that meet become; anything else stays as it is. */
const MEETING = HashMap.fromIterable([
  ["!.", "!"],
  ["!:", "!"],
  ["?.", "?"],
  ["?:", "?"],
  [".:", ".:"],
  [":.", ":"],
  [":!", "!"],
  [":?", "?"],
  [";.", ";"],
  [";:", ";"],
  [";!", "!"],
  [";?", "?"],
]);

const PUNCTUATION = /[.,:;!?]/;

/** The text of two leaves that meet, with the punctuation between them settled. */
const meet = (before: string, after: string): readonly [string, string] => {
  const last = before.slice(-1);
  const first = after.slice(0, 1);
  if (last === " " && first === " ") return [before, after.replace(/^ +/, "")];
  if (!PUNCTUATION.test(last) || !PUNCTUATION.test(first)) return [before, after];
  if (last === first) return [before, after.slice(1)];
  return Option.match(HashMap.get(MEETING, `${last}${first}`), {
    onNone: () => [before, after],
    onSome: (both) =>
      both === last
        ? [before, after.slice(1)]
        : both === first
          ? [before.slice(0, -1), after]
          : [before, after],
  });
};

/** Settles text that comes after a closing quotation mark with the text inside it. */
const settleQuoted = (inner: Leaf, leaf: Leaf, locale: Locale): void => {
  const [mark = ""] = /^[.,]/.exec(leaf.text) ?? [];
  if (String.isNonEmpty(mark) && locale.punctuationInQuote) {
    inner.text = meet(inner.text, mark).join("");
    leaf.text = leaf.text.slice(1);
    return;
  }
  // Outside, the mark in the quote gives way to the same one after it.
  leaf.text = meet(inner.text, leaf.text)[1];
};

/** Settles each leaf against the last one before it that has any text. */
const settle = (leaves: readonly Leaf[], locale: Locale): void => {
  Array.reduce(leaves, Array.empty<Leaf>(), (before, leaf) => {
    const last = before.at(-1);
    if (last === undefined || leaf.kind !== "text") {
      return String.isEmpty(leaf.text) ? before : [...before, leaf];
    }
    const inner = before.findLast((each) => each.kind !== "close");
    if (last.kind === "close" && inner?.kind === "text") {
      settleQuoted(inner, leaf, locale);
    } else if (last.kind === "text") {
      const [first, second] = meet(last.text, leaf.text);
      last.text = first;
      leaf.text = second;
    }
    return String.isEmpty(leaf.text) ? before : [...before, leaf];
  });
};

interface Context {
  readonly italic: boolean;
  readonly bold: boolean;
  readonly smallCaps: boolean;
}

const wrap = (tag: Styled["_tag"], children: RichText): RichText =>
  Array.isReadonlyArrayEmpty(children) ? [] : [{ _tag: tag, children }];

const formatRich = (
  format: CslFormatting,
  context: Context,
  render: (context: Context) => RichText,
): RichText => {
  const italic = format.fontStyle === undefined ? context.italic : format.fontStyle !== "normal";
  const bold = format.fontWeight === undefined ? context.bold : format.fontWeight === "bold";
  const smallCaps =
    format.fontVariant === undefined ? context.smallCaps : format.fontVariant === "small-caps";
  const inner = render({ italic, bold, smallCaps });
  // Upright inside italic is italic twice, which rich text flips.
  const styled = Array.reduce(
    [
      [italic !== context.italic, "Italic"],
      [bold && !context.bold, "Bold"],
      [smallCaps && !context.smallCaps, "SmallCaps"],
      [format.verticalAlign === "sup", "Superscript"],
      [format.verticalAlign === "sub", "Subscript"],
    ] as const,
    inner,
    (children, [applies, tag]) => (applies ? wrap(tag, children) : children),
  );
  return styled;
};

const richOf = (nodes: readonly Settled[], context: Context): RichText =>
  mergeText(
    Array.flatMap(nodes, (each): RichText => {
      if (isLeaf(each)) return String.isEmpty(each.text) ? [] : [{ _tag: "Text", text: each.text }];
      const inside = (next: Context) => richOf(each.children, next);
      return Match.value(each.node).pipe(
        Match.discriminatorsExhaustive("kind")({
          markup: ({ tag }) =>
            tag === "NoCase"
              ? inside(context)
              : tag === "Italic"
                ? wrap("Italic", inside({ ...context, italic: !context.italic }))
                : wrap(tag, inside(context)),
          format: ({ format }) => formatRich(format, context, inside),
          display: ({ display }) => {
            const children = inside(context);
            return Array.isReadonlyArrayEmpty(children)
              ? []
              : [{ _tag: "Display" as const, display, children }];
          },
          mark: () => inside(context),
        }),
      );
    }),
  );

/** Adjacent runs of text as one. */
const mergeText = (rich: RichText): RichText =>
  Array.reduce(rich, Array.empty<Inline>(), (nodes, node) => {
    const last = nodes.at(-1);
    return last !== undefined &&
      Predicate.isTagged(last, "Text") &&
      Predicate.isTagged(node, "Text")
      ? [...nodes.slice(0, -1), { _tag: "Text", text: last.text + node.text }]
      : [...nodes, node];
  });

/**
 * Rich text from what a layout built, with its parts settled against each other.
 *
 * @since 0.9.0
 */
export const finish = (output: Output, locale: Locale): RichText => {
  const tree = leavesOf(output, locale, 0);
  settle(flatten(tree), locale);
  return richOf(tree, { italic: false, bold: false, smallCaps: false });
};
