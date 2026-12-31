/**
 * Pandoc's citation syntax, as its manual describes it.
 *
 * The grammar is a flat list of tokens, folded over a stack of the brackets
 * open so far, so any nesting reads in linear time without recursion.
 *
 * @module effect-bib/citation/pandoc
 * @since 0.5.0
 */

import * as Compiler from "@thomasfosterau/effect-parse/Compiler";
import * as Parser from "@thomasfosterau/effect-parse/Parser";
import * as Token from "@thomasfosterau/effect-parse/Token";
import * as Array from "effect/Array";
import { constVoid } from "effect/Function";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type { CitationOccurrence } from "../CitationSyntax.ts";
import { citeWith, splitLocator, wordChar } from "./locator.ts";

/** A key where it was written: `-@{doe99}`. */
interface Key {
  readonly id: string;
  readonly suppressed: boolean;
  readonly start: number;
  readonly end: number;
}

const word = Token.takeWhile(wordChar, { min: 1 });

/** A key without braces: words joined by single punctuation characters, none of it at the end. */
const plainKey = Parser.taken(
  Parser.seq(
    word,
    Parser.repeat(
      Parser.alt(
        word,
        Parser.seq(Token.oneOf(":.#$%&-+?<>~/"), Parser.peek(Token.oneOf(wordChar))),
      ),
    ),
  ),
);

const keyText = Token.takeTill("{} \t\r\n", { min: 1 });

/** A key in braces, which may hold anything but a space, and one level of braces. */
const bracedKey = Parser.delimited(
  Token.literal("{"),
  Parser.taken(
    Parser.repeat(
      Parser.alt(keyText, Parser.seq(Token.literal("{"), Parser.opt(keyText), Token.literal("}"))),
      { min: 1 },
    ),
  ),
  Token.literal("}"),
);

const key = Parser.map(
  Parser.withSpan(
    Parser.seq(Parser.opt(Token.literal("-")), Token.literal("@"), Parser.alt(plainKey, bracedKey)),
  ),
  ([[minus, , id], { start, end }]): Key => ({ id, suppressed: Option.isSome(minus), start, end }),
);

/** Text that holds no citation: an escape, a word with an `@` in or after it, or anything else. */
const plain = Parser.alt(
  Parser.seq(Token.literal("\\"), Token.any),
  Parser.seq(word, Parser.opt(Parser.alt(Token.literal("-@"), Token.literal("@")))),
  Token.literal("--"),
  Token.any,
);

const mark = Parser.map(
  Parser.withSpan(
    Parser.alt(
      Token.literal("["),
      Token.literal("]"),
      Token.literal("{"),
      Token.literal("}"),
      Token.literal(";"),
    ),
  ),
  ([found, { start }]) => ({ found, start }),
);

/** One `;`-separated part of a bracket: where it starts and its first key. */
interface Item {
  readonly start: number;
  readonly end: number;
  readonly key: Option.Option<Key>;
}

/** A citation found so far, its cites not yet read. */
interface Draft {
  readonly start: number;
  readonly end: number;
  /** The key of an in-text citation. */
  readonly lead: Option.Option<Key>;
  readonly items: readonly Item[];
}

/** An open bracket or brace. */
interface Frame {
  readonly open: "[" | "{";
  readonly start: number;
  /** How many drafts there were when it opened: those after are inside it. */
  readonly drafts: number;
  readonly items: Item[];
  from: number;
  key: Option.Option<Key>;
}

interface State {
  readonly text: string;
  readonly drafts: Draft[];
  readonly frames: Frame[];
  /** How many of `frames` are `[`, so a stray `]` searches for nothing. */
  brackets: number;
}

const endItem = (frame: Frame, end: number): void => {
  frame.items.push({ start: frame.from, end, key: frame.key });
  frame.from = end + 1;
  frame.key = Option.none();
};

const hasKey = (item: Item): boolean => Option.isSome(item.key);

/** The most characters between an in-text key and its bracket. */
const MAX_GAP = 100;

/** The in-text citation just before a bracket, when only a space or a line break is between them. */
const leadOf = (state: State, frame: Frame): Option.Option<Draft> =>
  Option.filter(
    Array.get(state.drafts, frame.drafts - 1),
    (draft) =>
      Option.isSome(draft.lead) &&
      Array.isReadonlyArrayEmpty(draft.items) &&
      frame.start - draft.end <= MAX_GAP &&
      /^[ \t]*(?:\r?\n[ \t]*)?$/.test(state.text.slice(draft.end, frame.start)),
  );

/** Ends a `[…]`: a cluster when every item has a key, or the locator of the in-text key before it. */
const closeBracket = (state: State, frame: Frame, end: number): void => {
  endItem(frame, end - 1);
  const [first, ...others] = frame.items;
  if (first === undefined || !Array.every(others, hasKey)) return;
  if (hasKey(first)) {
    state.drafts.length = frame.drafts;
    state.drafts.push({ start: frame.start, end, lead: Option.none(), items: frame.items });
    return;
  }
  // `[text](url)` and `[text][ref]` are links.
  if (/^[([]/.test(state.text.slice(end, end + 1))) return;
  Option.map(leadOf(state, frame), (draft) => {
    state.drafts.length = frame.drafts - 1;
    state.drafts.push({ ...draft, end, items: frame.items });
  });
};

const onKey = (state: State, found: Key): void => {
  const frame = Array.last(state.frames);
  if (Option.isSome(frame) && Option.isNone(frame.value.key)) frame.value.key = Option.some(found);
  state.drafts.push({ start: found.start, end: found.end, lead: Option.some(found), items: [] });
};

const onMark = (state: State, { found, start }: Parser.Parser.Success<typeof mark>): void => {
  const top = Array.last(state.frames);
  if (found === "[" || found === "{") {
    if (found === "[") state.brackets += 1;
    state.frames.push({
      open: found,
      start,
      drafts: state.drafts.length,
      items: [],
      from: start + 1,
      key: Option.none(),
    });
  } else if (found === ";") {
    Option.map(top, (frame) => endItem(frame, start));
  } else if (found === "}") {
    if (Option.exists(top, (frame) => frame.open === "{")) state.frames.pop();
  } else if (state.brackets > 0) {
    state.brackets -= 1;
    // A brace left open inside the bracket is text.
    const depth = Array.findLastIndex(state.frames, (frame) => frame.open === "[");
    Option.map(depth, (at) =>
      Array.forEach(Array.take(state.frames.splice(at), 1), (frame) =>
        closeBracket(state, frame, start + 1),
      ),
    );
  }
};

/** Every token, as the change it makes to the state. */
const changes = Compiler.closure(
  Parser.fold(
    Parser.alt(
      Parser.map(mark, (at) => (state: State) => onMark(state, at)),
      Parser.map(key, (found) => (state: State) => onKey(state, found)),
      Parser.as(plain, constVoid),
    ),
    {
      init: (): Array<(state: State) => void> => [],
      f: (all, change) => {
        // Plain text changes nothing.
        if (change !== constVoid) all.push(change);
        return all;
      },
    },
  ),
);

const occurrenceOf = (text: string, draft: Draft): CitationOccurrence => {
  const cites = Array.flatMap(draft.items, (item) =>
    Array.map(Option.toArray(item.key), (found) =>
      citeWith(
        found.id,
        found.suppressed ? "suppress-author" : "normal",
        text.slice(item.start, found.start),
        splitLocator(text.slice(found.end, item.end)),
      ),
    ),
  );
  const lead = Array.map(Option.toArray(draft.lead), (found) =>
    citeWith(
      found.id,
      found.suppressed ? "suppress-author" : "author-in-text",
      "",
      Option.match(Array.head(draft.items), {
        onNone: () => ({}),
        onSome: (item) => splitLocator(text.slice(item.start, item.end)),
      }),
    ),
  );
  return {
    cluster: { cites: [...lead, ...cites] },
    span: { start: draft.start, end: draft.end },
  };
};

/**
 * Every citation of a Pandoc Markdown text, in order.
 *
 * @since 0.5.0
 */
export function readPandoc(text: string): ReadonlyArray<CitationOccurrence> {
  const state: State = { text, drafts: [], frames: [], brackets: 0 };
  // A `fold` with no minimum always succeeds.
  const found = Parser.parsePeek(changes, text);
  Array.forEach(Result.isSuccess(found) ? found.success[1] : [], (change) => change(state));
  return Array.map(state.drafts, (draft) => occurrenceOf(text, draft));
}
