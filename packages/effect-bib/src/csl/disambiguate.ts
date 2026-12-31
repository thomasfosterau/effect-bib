/**
 * Telling cites apart that would look the same: more names, then given
 * names, then whatever the style keeps for the purpose, then a year suffix.
 *
 * @module effect-bib/csl/disambiguate
 * @since 0.9.0
 */

import { constant } from "effect/Function";
import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Match from "effect/Match";
import * as MutableHashMap from "effect/MutableHashMap";
import * as MutableRef from "effect/MutableRef";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import { type CslJsonItem, CslName } from "../Record.ts";
import type { CslCitation, CslRenderNode, CslStyleAst } from "./ast.ts";
import { type CiteContext, renderItem, type SectionContext } from "./evaluate.ts";
import type { GivenLevel, NameDistinction } from "./names.ts";
import { countNames, joined, plainText } from "./output.ts";

/**
 * How one item's cites differ from the others'.
 *
 * @since 0.9.0
 */
export interface Distinction {
  readonly names: NameDistinction;
  readonly isAmbiguous: boolean;
  readonly yearSuffix: Option.Option<string>;
}

/**
 * The nodes of a style's sections and macros, once each.
 *
 * @since 0.9.0
 */
export const allNodes = (
  nodes: readonly CslRenderNode[],
  ast: CslStyleAst,
): readonly CslRenderNode[] => {
  const inside = (node: CslRenderNode): readonly CslRenderNode[] => [
    node,
    ...Match.value(node).pipe(
      Match.tag("Group", ({ children }) => Array.flatMap(children, inside)),
      Match.tag("Names", ({ substitute }) => Array.flatMap(substitute, inside)),
      Match.tag("Choose", ({ branches, elseNodes }) => [
        ...Array.flatMap(branches, (branch) => Array.flatMap(branch.nodes, inside)),
        ...Array.flatMap(elseNodes, inside),
      ]),
      Match.orElse(() => []),
    ),
  ];
  return [
    ...Array.flatMap(nodes, inside),
    ...Array.flatMap(Array.fromIterable(HashMap.values(ast.macros)), (macro) =>
      Array.flatMap(macro, inside),
    ),
  ];
};

const readsAmbiguity = (node: CslRenderNode): boolean =>
  Predicate.isTagged(node, "Choose") &&
  Array.some(node.branches, ({ condition }) =>
    Array.some(condition.tests, ({ kind }) => kind === "disambiguate"),
  );

/** `a` to `z`, then `aa`, `ab` and so on. */
const suffixAt = (index: number): string =>
  index < 26
    ? globalThis.String.fromCharCode(97 + index)
    : `${suffixAt(Math.floor(index / 26) - 1)}${suffixAt(index % 26)}`;

const decodeNames = Schema.decodeUnknownOption(Schema.Array(CslName));

const nameKey = (name: CslName): string =>
  `${name["non-dropping-particle"] ?? ""} ${name.family ?? name.literal ?? ""}`;

const initials = (name: CslName): string =>
  Array.join(
    Array.map((name.given ?? "").split(/[\s.-]+/), (word) => word.slice(0, 1)),
    "",
  );

/** `J.J.` and `J. J.` are the same. */
const spaced = (given: string): string => given.replace(/[\s.]+/g, " ").trim();

/** What a person's given name needs to be told from every other of the family name. */
const levelsOf = (
  people: readonly CslName[],
  onlyInitials: boolean,
): ((name: CslName) => GivenLevel) => {
  const families = Array.groupBy(people, nameKey);
  return (name) => {
    const others = Array.filter(
      Option.getOrElse(Record.get(families, nameKey(name)), constant([])),
      ({ given = "" }) => spaced(given) !== spaced(name.given ?? ""),
    );
    if (name.given === undefined || Array.isReadonlyArrayEmpty(others)) return 0;
    const isTold = Array.every(others, (other) => initials(other) !== initials(name));
    if (!onlyInitials) return isTold ? 1 : 2;
    return Array.some(others, (other) => initials(other) !== initials(name)) ? 1 : 0;
  };
};

interface Form {
  readonly extraNames: number;
  /** By-cite levels for each name, on top of what the rule gives everywhere. */
  readonly levels: readonly GivenLevel[];
  readonly isAmbiguous: boolean;
}

const plain: Form = { extraNames: 0, levels: [], isAmbiguous: false };

/** The most names to try, in a list as long as a collaboration's. */
const MAX_NAMES = 50;

/**
 * @since 0.9.0
 */
export interface DisambiguateOptions {
  readonly citation: CslCitation;
  readonly section: SectionContext;
  readonly items: HashMap.HashMap<string, CslJsonItem>;
  /** Every item, in the order of the bibliography, which the year suffixes follow. */
  readonly ids: readonly string[];
  readonly contextOf: (id: string) => CiteContext;
}

/** What tells one item in one form from another, to render each once. */
const keyOf = (id: string, { extraNames, levels, isAmbiguous }: Form): string =>
  `${id}\u0000${extraNames}\u0000${levels.join("")}\u0000${isAmbiguous}`;

/**
 * How each item differs from the others in its cites.
 *
 * @since 0.9.0
 */
export const disambiguate = ({
  citation,
  section,
  items,
  ids,
  contextOf,
}: DisambiguateOptions): HashMap.HashMap<string, Distinction> => {
  const nodes = allNodes(citation.layout.nodes, section.ast);
  const hasOwnForm = Array.some(nodes, readsAmbiguity);
  const rule = citation.givenNameRule;
  const variables = Array.dedupe([
    ...Array.flatMap(nodes, (node) => (Predicate.isTagged(node, "Names") ? node.variables : [])),
    "author",
  ]);
  const namesOf = (id: string): readonly CslName[] =>
    Option.getOrElse(
      Option.firstSomeOf(
        Array.map(variables, (variable) =>
          Option.filter(
            Option.flatMap(HashMap.get(items, id), (item) => decodeNames(item[variable])),
            Array.isReadonlyArrayNonEmpty,
          ),
        ),
      ),
      constant([]),
    );
  const isPrimary = rule.startsWith("primary-name");
  const everywhere =
    citation.addGivenName && rule !== "by-cite"
      ? levelsOf(
          Array.flatMap(ids, (id) => (isPrimary ? namesOf(id).slice(0, 1) : namesOf(id))),
          rule.endsWith("with-initials"),
        )
      : () => 0 as const;
  const distinctionOf = ({ extraNames, levels }: Form): NameDistinction => ({
    extraNames,
    given: (name, index) => {
      const own = levels[index] ?? 0;
      const shared = isPrimary && index > 0 ? 0 : everywhere(name);
      return own > shared ? own : shared;
    },
  });

  const rendered = MutableHashMap.empty<string, string>();
  /** How many names each rendered form showed. */
  const nameCounts = MutableHashMap.empty<string, number>();
  const textOf = (id: string, form: Form): string => {
    const key = keyOf(id, form);
    return Option.getOrElse(MutableHashMap.get(rendered, key), () => {
      const written = Option.match(HashMap.get(items, id), {
        onNone: constant(id),
        // When it was read isn't what tells one work from another.
        onSome: ({ accessed: _, ...item }) => {
          const output = joined(
            renderItem(citation.layout.nodes, section, item, {
              ...contextOf(id),
              distinction: distinctionOf(form),
              isAmbiguous: form.isAmbiguous,
            }),
            "",
          );
          MutableHashMap.set(nameCounts, key, countNames(output));
          return plainText(output);
        },
      });
      MutableHashMap.set(rendered, key, written);
      return written;
    });
  };

  const forms = MutableHashMap.fromIterable(Array.map(ids, (id) => [id, plain] as const));
  const formOf = (id: string) => Option.getOrElse(MutableHashMap.get(forms, id), constant(plain));
  /** The ids whose cites are the same as another's, together. */
  const clashes = (): ReadonlyArray<readonly string[]> =>
    Array.filter(
      Record.values(Array.groupBy(ids, (id) => textOf(id, formOf(id)))),
      (group) => group.length > 1,
    );
  /**
   * The least that tells `id` from the rest of `group`: at each step one more
   * name, or more of the given name of one already shown, kept if it helps.
   */
  const told = (group: readonly string[], id: string): Form => {
    const others = Array.filter(group, (each) => each !== id);
    const clashing = (form: Form): number => {
      const own = textOf(id, form);
      return Array.countBy(others, (each) => textOf(each, form) === own);
    };
    const most = citation.addNames ? Math.min(MAX_NAMES, namesOf(id).length) : 0;
    const isByCite = citation.addGivenName && rule === "by-cite";
    const best = MutableRef.make({ form: plain, clashes: clashing(plain) });
    const keepIfBetter = (form: Form): boolean => {
      const count = clashing(form);
      const isBetter = count < MutableRef.get(best).clashes;
      if (isBetter) MutableRef.set(best, { form, clashes: count });
      return isBetter;
    };
    const isDone = () => MutableRef.get(best).clashes === 0;
    const shown = (form: Form) => MutableHashMap.get(nameCounts, keyOf(id, form));
    const countOf = (form: Form) => {
      textOf(id, form);
      return Math.min(MAX_NAMES, Option.getOrElse(shown(form), constant(0)));
    };
    const expand = (extraNames: number, from: number): void => {
      const to = countOf({ ...plain, extraNames });
      Array.forEach(
        Array.makeBy(Math.max(to - from, 0), (index) => from + index),
        (index) => {
          Array.forEach([1, 2] as const, (level) => {
            if (isDone()) return;
            const { levels } = MutableRef.get(best).form;
            keepIfBetter({
              extraNames,
              isAmbiguous: false,
              levels: Array.makeBy(Math.max(levels.length, index + 1), (at) =>
                at === index ? level : (levels[at] ?? 0),
              ),
            });
          });
        },
      );
    };
    if (isByCite) expand(0, 0);
    Array.forEach(
      Array.makeBy(most, (index) => index + 1),
      (extraNames) => {
        if (isDone() || extraNames > most) return;
        const before = countOf({ ...plain, extraNames: extraNames - 1 });
        keepIfBetter({ ...MutableRef.get(best).form, extraNames });
        if (isByCite) expand(extraNames, before);
      },
    );
    return MutableRef.get(best).form;
  };

  if (citation.addNames || (citation.addGivenName && rule === "by-cite")) {
    const found = Array.flatMap(clashes(), (group) =>
      Array.map(group, (id) => [id, told(group, id)] as const),
    );
    Array.forEach(found, ([id, form]) => MutableHashMap.set(forms, id, form));
  }
  if (hasOwnForm) {
    Array.forEach(clashes(), (group) =>
      Array.forEach(group, (id) =>
        MutableHashMap.set(forms, id, { ...formOf(id), isAmbiguous: true }),
      ),
    );
  }
  const suffixes = citation.addYearSuffix
    ? HashMap.fromIterable(
        Array.flatMap(clashes(), (group) =>
          Array.map(
            Array.filter(ids, (id) => Array.contains(group, id)),
            (id, index) => [id, suffixAt(index)] as const,
          ),
        ),
      )
    : HashMap.empty<string, string>();
  return HashMap.fromIterable(
    Array.map(
      ids,
      (id) =>
        [
          id,
          {
            names: distinctionOf(formOf(id)),
            isAmbiguous: formOf(id).isAmbiguous,
            yearSuffix: Option.filter(HashMap.get(suffixes, id), String.isNonEmpty),
          },
        ] as const,
    ),
  );
};
