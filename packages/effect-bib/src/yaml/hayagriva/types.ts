/**
 * The Hayagriva entry types and roles against CSL's, both ways. Reading
 * follows Hayagriva's own CSL mapping where it has one, so a file cites the
 * same here as in Typst. Internal.
 *
 * @module effect-bib/yaml/hayagriva/types
 * @since 0.6.0
 */

import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Struct from "effect/Struct";
import * as Tuple from "effect/Tuple";
import type { BiblioRecord, CslItemType } from "../../Record.ts";

/** Hayagriva writes its keywords in any case, with or without hyphens (`CastMember`, `cast-member`). */
const keyword = (text: string): string => text.toLowerCase().replace(/[-_\s]/g, "");

/** How a type reads: the parent types that decide it, first match first, and the type without one. */
interface Reading {
  readonly within: ReadonlyArray<readonly [parent: string, type: CslItemType]>;
  readonly alone: CslItemType;
}

/** A type whose parents do not matter. */
const always = (alone: CslItemType): Reading => ({ within: [], alone });

/** A type its parents decide, `alone` when none of them does. */
const within = (alone: CslItemType, ...parents: Reading["within"]): Reading => ({
  within: parents,
  alone,
});

const READINGS = {
  article: within(
    "article",
    ["periodical", "article-journal"],
    ["newspaper", "article-newspaper"],
    ["proceedings", "paper-conference"],
    ["blog", "post-weblog"],
    ["report", "report"],
    ["thesis", "thesis"],
    ["reference", "entry-encyclopedia"],
    ["book", "chapter"],
    ["anthology", "chapter"],
    ["thread", "post"],
    ["web", "webpage"],
    ["conference", "speech"],
  ),
  chapter: within("chapter", ["reference", "entry-encyclopedia"]),
  entry: within("entry", ["reference", "entry-encyclopedia"]),
  anthos: always("chapter"),
  report: always("report"),
  thesis: always("thesis"),
  web: within("webpage", ["blog", "post-weblog"], ["thread", "post"]),
  scene: within("motion_picture", ["performance", "performance"]),
  artwork: within("graphic", ["article", "figure"]),
  patent: always("patent"),
  case: always("legal_case"),
  newspaper: always("periodical"),
  legislation: always("legislation"),
  manuscript: always("manuscript"),
  original: always("document"),
  post: always("post"),
  misc: always("document"),
  performance: always("performance"),
  periodical: always("periodical"),
  proceedings: always("book"),
  book: within("book", ["periodical", "periodical"]),
  blog: always("webpage"),
  reference: always("book"),
  conference: always("event"),
  anthology: always("collection"),
  repository: always("software"),
  thread: always("webpage"),
  video: within("motion_picture", ["video", "broadcast"], ["audio", "broadcast"]),
  audio: within("song", ["audio", "broadcast"], ["video", "broadcast"], ["book", "musical_score"]),
  exhibition: always("event"),
  letter: always("personal_communication"),
} satisfies Readonly<Record<string, Reading>>;

/**
 * An entry type of Hayagriva.
 *
 * @category internal
 * @since 0.6.0
 */
export type EntryType = keyof typeof READINGS;

const ENTRY_TYPES = HashMap.fromIterable<string, EntryType>(
  Array.map(Struct.keys(READINGS), (type) => [type, type] as const),
);

/** The type of a parent that names none, by its child's type. */
const DEFAULT_PARENTS = HashMap.fromIterable<EntryType, EntryType>([
  ["article", "periodical"],
  ["chapter", "book"],
  ["entry", "reference"],
  ["anthos", "anthology"],
  ["web", "web"],
  ["scene", "video"],
  ["artwork", "exhibition"],
  ["legislation", "anthology"],
  ["post", "post"],
  ["video", "video"],
  ["audio", "audio"],
]);

/** The types that are whole works: a parent is the collection they belong to, not their container. */
const WHOLE = HashSet.make(
  "anthology",
  "book",
  "newspaper",
  "performance",
  "periodical",
  "proceedings",
  "reference",
);

/**
 * True when a type's parent is the collection it belongs to.
 *
 * @category internal
 * @since 0.6.0
 */
export const isWhole = (type: string): boolean => HashSet.has(WHOLE, type);

/**
 * A type keyword as this module's tables spell it, or `None` for an unknown one.
 *
 * @category internal
 * @since 0.6.0
 */
export const knownType = (text: string): Option.Option<EntryType> =>
  HashMap.get(ENTRY_TYPES, keyword(text));

/**
 * The type of a parent that names none.
 *
 * @category internal
 * @since 0.6.0
 */
export const defaultParent = (child: EntryType): EntryType =>
  Option.getOrElse(HashMap.get(DEFAULT_PARENTS, child), () => "misc");

/**
 * The CSL type of an entry of type `type` with parents of types `parents`.
 *
 * @category internal
 * @since 0.6.0
 */
export function cslType(type: EntryType, parents: readonly EntryType[]): CslItemType {
  const reading: Reading = READINGS[type];
  return Option.match(
    Array.findFirst(reading.within, ([parent]) => parents.some((one) => one === parent)),
    { onNone: () => reading.alone, onSome: Tuple.get(1) },
  );
}

/** How a CSL type is written: its entry type, and the type of the parent it needs. */
interface Writing {
  readonly type: string;
  readonly parent: Option.Option<string>;
}

/** A type written without a parent of its own. */
const alone = (type: string): Writing => ({ type, parent: Option.none() });

/** A type its parent's type tells apart from others, so the parent is always written. */
const under = (type: string, parent: string): Writing => ({ type, parent: Option.some(parent) });

const WRITINGS: Readonly<Record<CslItemType, Writing>> = {
  article: alone("article"),
  "article-journal": under("article", "periodical"),
  "article-magazine": under("article", "periodical"),
  "article-newspaper": under("article", "newspaper"),
  bill: alone("legislation"),
  book: alone("book"),
  broadcast: under("video", "video"),
  chapter: under("chapter", "book"),
  classic: alone("book"),
  collection: alone("anthology"),
  dataset: alone("repository"),
  document: alone("misc"),
  entry: alone("entry"),
  "entry-dictionary": under("entry", "reference"),
  "entry-encyclopedia": under("entry", "reference"),
  event: alone("exhibition"),
  figure: under("artwork", "article"),
  graphic: alone("artwork"),
  hearing: alone("misc"),
  interview: alone("misc"),
  legal_case: alone("case"),
  legislation: alone("legislation"),
  manuscript: alone("manuscript"),
  map: alone("artwork"),
  motion_picture: alone("video"),
  musical_score: under("audio", "book"),
  pamphlet: alone("book"),
  "paper-conference": under("article", "proceedings"),
  patent: alone("patent"),
  performance: alone("performance"),
  periodical: alone("periodical"),
  // `letter` is documented, but no release up to 0.10.1 has it, and an unknown type fails the file.
  personal_communication: alone("misc"),
  post: alone("post"),
  "post-weblog": under("article", "blog"),
  regulation: alone("legislation"),
  report: alone("report"),
  review: under("article", "periodical"),
  "review-book": under("article", "periodical"),
  software: alone("repository"),
  song: alone("audio"),
  speech: alone("article"),
  standard: alone("report"),
  thesis: alone("thesis"),
  treaty: alone("legislation"),
  webpage: alone("web"),
};

/**
 * How a CSL type is written.
 *
 * @category internal
 * @since 0.6.0
 */
export const writing = (type: CslItemType): Writing => WRITINGS[type];

/**
 * A name variable an `affiliated` role fills.
 *
 * @category internal
 * @since 0.6.0
 */
export type RoleVariable =
  | "compiler"
  | "composer"
  | "contributor"
  | "director"
  | "executive-producer"
  | "illustrator"
  | "narrator"
  | "organizer"
  | "performer"
  | "producer"
  | "script-writer"
  | "series-creator"
  | "translator";

/**
 * The `affiliated` roles with a CSL name variable: `[role, variable]`.
 *
 * @category internal
 * @since 0.6.0
 */
export const ROLES: ReadonlyArray<readonly [string, RoleVariable & keyof BiblioRecord]> = [
  ["translator", "translator"],
  ["compiler", "compiler"],
  ["collaborator", "contributor"],
  ["organizer", "organizer"],
  ["cast-member", "performer"],
  ["composer", "composer"],
  ["producer", "producer"],
  ["executive-producer", "executive-producer"],
  ["writer", "script-writer"],
  ["director", "director"],
  ["illustrator", "illustrator"],
  ["narrator", "narrator"],
  ["founder", "series-creator"],
];

const ROLE_VARIABLES = HashMap.fromIterable(
  Array.map(ROLES, ([role, variable]) => [keyword(role), variable] as const),
);

/**
 * The CSL name variable of a role, or `None` for a role CSL has no variable for.
 *
 * @category internal
 * @since 0.6.0
 */
export const roleVariable = (role: string): Option.Option<RoleVariable> =>
  HashMap.get(ROLE_VARIABLES, keyword(role));
