/**
 * A whole document through a CSL style: its citations, in order, and its
 * bibliography.
 *
 * @module effect-bib/csl/process
 * @since 0.9.0
 */

import { constant } from "effect/Function";
import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as String from "effect/String";
import { type BiblioRecord, type CslJsonItem, toCslJson } from "../Record.ts";
import { citePositions, uniqueInOrder } from "../render/positions.ts";
import { type RichText, toPlainText } from "../render/rich.ts";
import type {
  CitationCluster,
  CitationStyle,
  Cite,
  CitePosition,
  RenderedBibliography,
} from "../render/types.ts";
import type { CslBibliography, CslCitation, CslSection, CslStyleAst } from "./ast.ts";
import { allNodes, disambiguate, type Distinction } from "./disambiguate.ts";
import { type CiteContext, renderItem, type SectionContext } from "./evaluate.ts";
import { layered, type CslLocale as Locale } from "./locale.ts";
import {
  affixed,
  finish,
  formatted,
  fromField,
  isEmpty,
  joined,
  mapMarked,
  marked,
  type Output,
  plainText,
  replaceMarked,
  text,
} from "./output.ts";
import { sortedBy, sortText } from "./sort.ts";
import { applyTextCase } from "./text-case.ts";

/**
 * The locale with the style's own terms over it: those for any locale, its language, then itself.
 *
 * @since 0.9.0
 */
export const localeFor = (ast: CslStyleAst, locale: Locale): Locale => {
  const [language = ""] = locale.id.split("-");
  const parts = Array.flatMap([undefined, language, locale.id], (id) =>
    Array.filter(ast.locales, (part) => part.id === id),
  );
  return { ...Array.reduce(Array.dedupe(parts), locale, layered), id: locale.id };
};

/**
 * @since 0.9.0
 */
export const sectionOf = (
  section: CslSection,
  ast: CslStyleAst,
  locale: Locale,
): SectionContext => ({
  ast,
  locale,
  names: { ...ast.names, ...section.names },
  namesDelimiter: section.namesDelimiter ?? ast.namesDelimiter ?? "",
  placesYearSuffix: Array.some(
    allNodes(section.layout.nodes, ast),
    (node) =>
      Predicate.isTagged(node, "Text") &&
      Predicate.isTagged(node.source, "Variable") &&
      node.source.variable === "year-suffix",
  ),
});

/** The text of a node's output, for comparing. */
const plainOf = (output: Option.Option<Output>): string =>
  Option.match(output, { onNone: constant(""), onSome: plainText });

// ── Citations ─────────────────────────────────────────────────────────────

/** One cite of a cluster, rendered. */
interface Written {
  readonly cite: Cite;
  readonly context: CiteContext;
  readonly output: Output;
  readonly names: string;
  /** Its text with neither names nor year suffix, where collapsing needs it. */
  readonly rest: string;
}

const isBare = ({ prefix = "", suffix = "", locator = "" }: Cite): boolean =>
  String.isEmpty(`${prefix}${suffix}${locator}`.trim());

/** A cite's own words around it, with a space where they need one. */
const withOwnAffixes = ({ prefix = "", suffix = "" }: Cite, output: Output): Output => {
  const before = prefix.trimStart();
  const after = suffix.trimEnd();
  return [
    ...fromField(String.isEmpty(before) || /[\s([’'“"]$/.test(before) ? before : `${before} `),
    ...output,
    ...fromField(String.isEmpty(after) || /^[\s,;.:)\]]/.test(after) ? after : ` ${after}`),
  ];
};

/** A note that starts with a term, such as "ibid.", starts with a capital. */
const capitalised = (output: Output): Output =>
  Option.match(
    Option.filter(marked(output, "term"), (term) =>
      plainText(output).trimStart().startsWith(plainText(term)),
    ),
    {
      onNone: () => output,
      onSome: (term) =>
        replaceMarked(output, "term", applyTextCase(term, "capitalize-first", true)),
    },
  );

/** What follows a cite, and what goes between it and the next. */
interface Piece {
  readonly output: Output;
  readonly delimiter: string;
}

const inSequence = (pieces: readonly Piece[]): Output =>
  Array.flatMap(pieces, ({ output, delimiter }, index) => {
    const next = Option.match(Array.get(pieces, index + 1), {
      onNone: constant(""),
      onSome: (piece) => plainText(piece.output).trimStart(),
    });
    // A cite whose own prefix or suffix has the punctuation needs no delimiter.
    if (String.isEmpty(next) || /^[,.;:]/.test(next)) return output;
    return [...output, ...text(/[,;]\s*$/.test(plainText(output)) ? " " : delimiter)];
  });

/** Runs of neighbours that `follows` links. */
const runsOf = <A>(all: readonly A[], follows: (first: A, second: A) => boolean) =>
  Array.reduce(all, Array.empty<readonly A[]>(), (runs, one) => {
    const run = runs.at(-1);
    const last = run?.at(-1);
    return run !== undefined && last !== undefined && follows(last, one)
      ? [...runs.slice(0, -1), [...run, one]]
      : [...runs, [one]];
  });

/** `1, 2, 3` as `1–3`, for cites that are nothing but their number. */
const collapseNumbers = (
  written: readonly Written[],
  delimiter: string,
  after: string,
): readonly Piece[] => {
  const runs = runsOf(
    written,
    (first, second) =>
      isBare(first.cite) &&
      isBare(second.cite) &&
      first.context.citationNumber !== undefined &&
      second.context.citationNumber === first.context.citationNumber + 1,
  );
  return Array.flatMap(runs, (run): readonly Piece[] => {
    const [first] = run;
    const last = run.at(-1);
    return run.length > 2 && first !== undefined && last !== undefined
      ? [{ output: [...first.output, ...text("–"), ...last.output], delimiter: after }]
      : Array.map(run, ({ output }, index) => ({
          output,
          delimiter: index === run.length - 1 && run.length > 1 ? after : delimiter,
        }));
  });
};

/** Cites of the same names together, where the first of them is. */
const groupedByNames = (
  written: readonly Written[],
  keyOf: (written: Written) => string,
): readonly (readonly Written[])[] => {
  const keyed = Array.map(written, (each, index) => ({
    each,
    key: keyOf(each) || `\u0000${index}`,
  }));
  return Array.map(Array.dedupe(Array.map(keyed, ({ key }) => key)), (key) =>
    Array.filterMap(keyed, ({ each, key: own }) =>
      own === key ? Result.succeed(each) : Result.failVoid,
    ),
  );
};

const suffixOf = ({ output }: Written): string => plainOf(marked(output, "year-suffix"));

/** `2000a, 2000b` as `2000a, b`, or for `isRanged` three or more as `2000a–c`. */
const collapseSuffixes = (
  group: readonly Written[],
  citation: CslCitation,
  delimiter: string,
  following: { readonly group: string; readonly after: string },
): readonly Piece[] => {
  const isRanged = citation.collapse === "year-suffix-ranged";
  const runs = runsOf(
    group,
    (first, second) =>
      isBare(first.cite) &&
      String.isNonEmpty(suffixOf(first)) &&
      String.isNonEmpty(suffixOf(second)) &&
      first.rest === second.rest,
  );
  return Array.flatMap(runs, (run): readonly Piece[] => {
    const [first, ...rest] = run;
    if (first === undefined) return [];
    const between = citation.yearSuffixDelimiter ?? citation.citeGroupDelimiter ?? delimiter;
    const stretches = runsOf(
      run,
      (one, other) =>
        isRanged &&
        isBare(other.cite) &&
        suffixOf(other).charCodeAt(0) === suffixOf(one).charCodeAt(0) + 1,
    );
    const only = (each: Written): Output =>
      each === first
        ? first.output
        : withOwnAffixes(
            each.cite,
            Option.getOrElse(marked(each.output, "year-suffix"), constant([])),
          );
    const pieces = Array.flatMap(stretches, (stretch): readonly Output[] => {
      const [one] = stretch;
      const last = stretch.at(-1);
      return stretch.length > 2 && one !== undefined && last !== undefined
        ? [[...only(one), ...text("–"), ...only(last)]]
        : Array.map(stretch, only);
    });
    return Array.isReadonlyArrayEmpty(rest)
      ? [{ output: first.output, delimiter: following.group }]
      : [{ output: joined(pieces, between), delimiter: following.after }];
  });
};

// ── The document ──────────────────────────────────────────────────────────

/** An item with where it is in the document. */
interface Entry {
  readonly id: string;
  readonly item: CslJsonItem;
  /** Its place among the items, by first citation. */
  readonly place: number;
}

/**
 * A style's {@link CitationStyle.process}.
 *
 * @since 0.9.0
 */
export const processFor =
  (ast: CslStyleAst, locale: Locale, styleId: string): NonNullable<CitationStyle["process"]> =>
  (clusters, records, { nocite = [] }) => {
    const { citation } = ast;
    const byId = HashMap.fromIterable(
      Array.map(records, ([id, record]) => [id, toCslJson(record)] as const),
    );
    const citedIds = uniqueInOrder(
      Array.flatMap(clusters, ({ cites }) => Array.map(cites, ({ id }) => id)),
    );
    const ids = Array.filter(
      uniqueInOrder([...citedIds, ...(nocite === "*" ? Array.map(records, ([id]) => id) : nocite)]),
      (id) => HashMap.has(byId, id),
    );
    const entries = Array.getSomes(
      Array.map(ids, (id, index) =>
        Option.map(HashMap.get(byId, id), (item): Entry => ({ id, item, place: index + 1 })),
      ),
    );
    const inBibliography = Option.match(ast.bibliography, {
      onNone: () => entries,
      onSome: (bibliography) => {
        const section = sectionOf(bibliography, ast, locale);
        return sortedBy(entries, bibliography.sort, ({ item, place }, key) =>
          sortText(key, section, item, { citationNumber: place }),
        );
      },
    });
    const numbers = HashMap.fromIterable(
      Array.map(inBibliography, ({ id }, index) => [id, index + 1] as const),
    );
    const numberOf = (id: string) => Option.getOrElse(HashMap.get(numbers, id), constant(0));
    const section = sectionOf(citation, ast, locale);
    const distinctions = disambiguate({
      citation,
      section,
      items: byId,
      ids: Array.map(inBibliography, ({ id }) => id),
      contextOf: (id) => ({
        citationNumber: numberOf(id),
        // A note's later cites are the short ones, which can look the same.
        position: ast.class === "note" ? "subsequent" : "first",
      }),
    });
    const notes = Array.map(clusters, ({ note }, index) => note ?? index + 1);
    const positions = citePositions(clusters);
    const contextOf = (cluster: number, index: number, cite: Cite): CiteContext => {
      const own = notes[cluster] ?? 0;
      const earlier = Array.filterMap(clusters.slice(0, cluster), ({ cites }, at) =>
        Array.some(cites, ({ id }) => id === cite.id)
          ? Result.succeed(notes[at] ?? 0)
          : Result.failVoid,
      );
      const position: CitePosition = positions[cluster]?.[index] ?? "first";
      const [first] = earlier;
      const last = earlier.at(-1);
      return {
        citationNumber: numberOf(cite.id),
        position,
        isNearNote:
          position !== "first" && (last === undefined || own - last <= citation.nearNoteDistance),
        ...(first !== undefined && { firstNote: first }),
        ...(cite.locator !== undefined &&
          String.isNonEmpty(cite.locator.trim()) && {
            locator: cite.locator.trim(),
            label: cite.label ?? "page",
          }),
        ...distinguished(HashMap.get(distinctions, cite.id)),
      };
    };
    const citations = Array.map(clusters, (cluster, at) => {
      const rich = renderCluster(cluster, at, contextOf, { ast, section, items: byId });
      return { rich, text: toPlainText(rich), positions: positions[at] ?? [] };
    });
    return {
      citations,
      bibliography: Option.match(ast.bibliography, {
        onNone: (): RenderedBibliography => ({ style: styleId, entries: [] }),
        onSome: (bibliography) => ({
          style: styleId,
          entries: Array.map(
            renderEntries(
              bibliography,
              inBibliography,
              sectionOf(bibliography, ast, locale),
              (id) => ({
                citationNumber: numberOf(id),
                ...yearSuffixed(HashMap.get(distinctions, id)),
                isAmbiguous: Option.exists(
                  HashMap.get(distinctions, id),
                  ({ isAmbiguous }) => isAmbiguous,
                ),
              }),
            ),
            (rich, index) => ({
              index: index + 1,
              label: Option.none(),
              text: toPlainText(rich),
              rich,
              id: Option.map(Array.get(inBibliography, index), ({ id }) => id),
            }),
          ),
        }),
      }),
      missing: Array.filter(citedIds, (id) => !HashMap.has(byId, id)),
    };
  };

const yearSuffixed = (distinction: Option.Option<Distinction>) =>
  Option.match(
    Option.flatMap(distinction, ({ yearSuffix }) => yearSuffix),
    { onNone: constant({}), onSome: (yearSuffix) => ({ yearSuffix }) },
  );

const distinguished = (distinction: Option.Option<Distinction>) => ({
  ...yearSuffixed(distinction),
  ...Option.match(distinction, {
    onNone: constant({}),
    onSome: ({ names, isAmbiguous }) => ({ distinction: names, isAmbiguous }),
  }),
});

interface Document {
  readonly ast: CslStyleAst;
  readonly section: SectionContext;
  readonly items: HashMap.HashMap<string, CslJsonItem>;
}

const renderCluster = (
  { cites }: CitationCluster,
  at: number,
  contextOf: (cluster: number, index: number, cite: Cite) => CiteContext,
  { ast: { citation }, section, items }: Document,
): RichText => {
  const { layout } = citation;
  const all = Array.map(cites, (cite, index) => ({ cite, context: contextOf(at, index, cite) }));
  const ordered = sortedBy(all, citation.sort, ({ cite, context }, key) =>
    Option.match(HashMap.get(items, cite.id), {
      onNone: constant(""),
      onSome: (item) => sortText(key, section, item, context),
    }),
  );
  const isGrouped =
    citation.citeGroupDelimiter !== undefined ||
    (citation.collapse !== undefined && citation.collapse !== "citation-number");
  const isCollapsingSuffixes =
    citation.collapse === "year-suffix" || citation.collapse === "year-suffix-ranged";
  const outputOf = (cite: Cite, context: CiteContext): Output =>
    Option.match(HashMap.get(items, cite.id), {
      // Bold, so that a cite of nothing shows in a proof.
      onNone: () => formatted({ fontWeight: "bold" }, text(`${cite.id}?`)),
      onSome: (item) => joined(renderItem(layout.nodes, section, item, context), ""),
    });
  const write = (cite: Cite, context: CiteContext): Written => {
    const isLeading =
      section.ast.class === "note" &&
      (cite.prefix === undefined || String.isEmpty(cite.prefix.trim())
        ? cite === ordered[0]?.cite
        : /\S\s.*[.!?]["”’»]?\s*$/.test(cite.prefix));
    const plain = outputOf(cite, context);
    const output = isLeading ? capitalised(plain) : plain;
    const names = marked(output, "names");
    const shown =
      cite.mode === "author-only"
        ? Option.getOrElse(names, constant([]))
        : cite.mode === "suppress-author" || cite.mode === "author-in-text"
          ? outputOf(cite, { ...context, withoutNames: true })
          : output;
    const rest = isCollapsingSuffixes
      ? plainText(
          replaceMarked(outputOf(cite, { ...context, withoutNames: true }), "year-suffix", []),
        )
      : "";
    return { cite, context, output: withOwnAffixes(cite, shown), names: plainOf(names), rest };
  };
  const written = Array.filter(
    Array.map(ordered, ({ cite, context }) => write(cite, context)),
    ({ output }) => !isEmpty(output),
  );
  const delimiter = layout.delimiter ?? "";
  const after = citation.afterCollapseDelimiter ?? delimiter;
  const pieces =
    citation.collapse === "citation-number"
      ? collapseNumbers(written, delimiter, after)
      : isGrouped
        ? Array.flatMap(
            groupedByNames(
              written,
              ({ names, output, rest }) =>
                names ||
                // A cite without names can still share all but its year suffix.
                (isCollapsingSuffixes && Option.isSome(marked(output, "year-suffix")) ? rest : ""),
            ),
            (group): readonly Piece[] => {
              const groupDelimiter = citation.citeGroupDelimiter ?? ", ";
              const collapsed = Array.map(group, (each, index) =>
                index === 0 ||
                citation.collapse === undefined ||
                (each.cite.mode !== undefined && each.cite.mode !== "normal")
                  ? each
                  : {
                      ...each,
                      output: withOwnAffixes(
                        each.cite,
                        outputOf(each.cite, { ...each.context, withoutNames: true }),
                      ),
                    },
              );
              const inGroup = isCollapsingSuffixes
                ? collapseSuffixes(collapsed, citation, delimiter, { group: groupDelimiter, after })
                : Array.map(collapsed, (each) => ({
                    output: each.output,
                    delimiter:
                      citation.afterCollapseDelimiter !== undefined && !isBare(each.cite)
                        ? citation.afterCollapseDelimiter
                        : groupDelimiter,
                  }));
              return [
                {
                  output: inSequence(inGroup),
                  delimiter:
                    citation.collapse === "year" ||
                    (citation.collapse !== undefined && group.length > 1)
                      ? after
                      : delimiter,
                },
              ];
            },
          )
        : Array.map(written, ({ output }) => ({ output, delimiter }));
  const body = formatted(layout, affixed(layout, inSequence(pieces)));
  const [first] = ordered;
  const isNarrative = first?.cite.mode === "author-in-text";
  const isOnlyAuthor = Array.every(cites, ({ mode }) => mode === "author-only");
  const lead: Output =
    isNarrative && first !== undefined
      ? Option.getOrElse(marked(outputOf(first.cite, first.context), "names"), constant([]))
      : [];
  return finish(
    isOnlyAuthor
      ? inSequence(pieces)
      : joined([lead, body], section.ast.class === "note" ? "" : " "),
    section.locale,
  );
};

// ── The bibliography ──────────────────────────────────────────────────────

/** The names in an output, as plain text. */
const namesIn = (all: Output): readonly string[] => {
  const found = Array.empty<string>();
  mapMarked(all, "name", (each) => {
    found.push(plainText(each));
    return each;
  });
  return found;
};

/** The names of an entry that the one before has too, as the style writes them again. */
const substituted = (
  output: Output,
  before: Option.Option<Output>,
  { subsequentAuthorSubstitute, subsequentAuthorSubstituteRule: rule }: CslBibliography,
): Output => {
  const names = marked(output, "names");
  if (subsequentAuthorSubstitute === undefined || Option.isNone(names) || Option.isNone(before)) {
    return output;
  }
  const substitute = text(subsequentAuthorSubstitute);
  const own = namesIn(names.value);
  const previous = namesIn(before.value);
  const isSame = plainText(names.value) === plainText(before.value);
  const same = Option.getOrElse(
    Array.findFirstIndex(own, (name, index) => name !== previous[index]),
    () => own.length,
  );
  const upTo = (count: number): Output =>
    mapMarked(names.value, "name", (each, index) => (index < count ? substitute : each));
  const replaced =
    rule === "complete-all"
      ? isSame
        ? substitute
        : names.value
      : rule === "complete-each"
        ? upTo(isSame ? own.length : 0)
        : upTo(rule === "partial-each" ? same : Math.min(same, 1));
  return replaceMarked(output, "names", replaced);
};

const renderEntries = (
  bibliography: CslBibliography,
  entries: readonly Entry[],
  section: SectionContext,
  contextOf: (id: string) => CiteContext,
): readonly RichText[] => {
  const { layout, secondFieldAlign } = bibliography;
  const rendered = Array.map(entries, ({ id, item }) =>
    renderItem(layout.nodes, section, item, contextOf(id)),
  );
  const namesOf = (index: number) =>
    Option.flatMap(Array.get(rendered, index), (parts) => marked(joined(parts, ""), "names"));
  return Array.map(rendered, (parts, index) => {
    const own = Array.map(parts, (part) =>
      substituted(part, index === 0 ? Option.none() : namesOf(index - 1), bibliography),
    );
    const [first, ...rest] = own;
    const aligned: Output =
      secondFieldAlign !== undefined && first !== undefined && Array.isReadonlyArrayNonEmpty(rest)
        ? [
            {
              kind: "display",
              display: "left-margin",
              children: affixed({ prefix: layout.prefix ?? "" }, first),
            },
            {
              kind: "display",
              display: "right-inline",
              children: affixed({ suffix: layout.suffix ?? "" }, joined(rest, "")),
            },
          ]
        : affixed(layout, joined(own, ""));
    return finish(formatted(layout, aligned), section.locale);
  });
};

/**
 * One record on its own, as its entry in the bibliography.
 *
 * @since 0.9.0
 */
export const renderAlone = (ast: CslStyleAst, locale: Locale, record: BiblioRecord): RichText =>
  Option.match(ast.bibliography, {
    onNone: constant([]),
    onSome: (bibliography) =>
      Option.getOrElse(
        Array.head(
          renderEntries(
            bibliography,
            [{ id: "", item: toCslJson(record), place: 1 }],
            sectionOf(bibliography, ast, locale),
            () => ({ citationNumber: 1 }),
          ),
        ),
        constant([]),
      ),
  });
