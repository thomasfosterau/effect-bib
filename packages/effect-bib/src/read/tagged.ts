/**
 * The tagged-line machinery shared on purpose by the RIS, MEDLINE and
 * Refer readers: a record is a paragraph of `TAG value` lines, a line
 * without a tag continuing the previous value. Internal; not exported from
 * the package root.
 *
 * @copyright Thomas Foster
 * @module effect-bib/read/tagged
 * @since 0.3.1
 */

import * as Array from "effect/Array";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Option from "effect/Option";
import * as String from "effect/String";
import { LINE_BREAK } from "../lines.ts";
import {
  at,
  capped,
  endOutcomes,
  locator,
  type ParseOptions,
  type ParseOutcome,
  type Settings,
  settings,
  withinInputCap,
} from "./shared.ts";

/**
 * One record of a tagged-line format: its tags' values, in order, and the offset of its first line.
 *
 * @category internal
 * @since 0.3.1
 */
export interface TaggedRecord {
  readonly tags: MutableHashMap.MutableHashMap<string, string[]>;
  readonly offset: number;
}

/**
 * A tag line of a tagged-line format: the tag and the value, or `None` for a continuation.
 *
 * @category internal
 * @since 0.3.1
 */
export type TagLine = (line: string) => Option.Option<readonly [tag: string, value: string]>;

/** Any one line break. */
const BREAK = new RegExp(LINE_BREAK);

/** A run of non-blank lines, each with its line break. */
const PARAGRAPH = new RegExp(
  globalThis.String.raw`(?:^|(?<=[\r\n]))(?:[^\S\r\n]*\S[^\r\n]*(?:${LINE_BREAK}|$))+`,
  "g",
);

/**
 * Splits a tagged-line document into records: each record a paragraph (a
 * run of non-blank lines), each tag line read by `tagLine`, and any other
 * line continuing the previous value (joined with a space). A paragraph with
 * no tag line is skipped. Stops one past the record cap.
 */
function splitTaggedRecords(content: string, tagLine: TagLine, maxRecords: number): TaggedRecord[] {
  const records: TaggedRecord[] = [];
  const paragraphs = Array.fromIterable(content.matchAll(PARAGRAPH));
  Array.forEach(paragraphs.slice(0, maxRecords + 1), (paragraph) => {
    const record: TaggedRecord = { tags: MutableHashMap.empty(), offset: paragraph.index };
    const last = Array.reduce(
      paragraph[0].split(BREAK),
      Option.none<string>(),
      (previous, line): Option.Option<string> =>
        Option.match(tagLine(line), {
          onSome: ([tag, value]) => {
            addTagged(record, tag, value.trim());
            return Option.some(tag);
          },
          onNone: () => {
            Option.map(previous, (tag) => continueTagged(record, tag, line.trim()));
            return previous;
          },
        }),
    );
    if (Option.isSome(last)) records.push(record);
  });
  return records;
}

/**
 * Appends a value to a record's tag.
 *
 * @category internal
 * @since 0.3.1
 */
export function addTagged(record: TaggedRecord, tag: string, value: string): void {
  const existing = MutableHashMap.get(record.tags, tag);
  if (Option.isNone(existing)) MutableHashMap.set(record.tags, tag, [value]);
  else existing.value.push(value);
}

/** Continues the last value of a record's tag with a wrapped line. */
function continueTagged(record: TaggedRecord, tag: string, text: string): void {
  Option.map(MutableHashMap.get(record.tags, tag), (values) => {
    if (String.isNonEmpty(text)) values[values.length - 1] = `${values[values.length - 1]} ${text}`;
  });
}

/**
 * The first value of a tag, or `None`.
 *
 * @category internal
 * @since 0.3.1
 */
export function taggedFirst(record: TaggedRecord, tag: string): Option.Option<string> {
  return Option.flatMap(MutableHashMap.get(record.tags, tag), Array.head);
}

/**
 * Every value of a tag, in order.
 *
 * @category internal
 * @since 0.3.1
 */
export function taggedValues(record: TaggedRecord, tag: string): readonly string[] {
  return Option.getOrElse(MutableHashMap.get(record.tags, tag), (): string[] => []);
}

/**
 * Parses a tagged-line document with a per-record mapping, keeping each record's position.
 *
 * @category internal
 * @since 0.3.1
 */
export function parseTagged(
  content: string,
  options: ParseOptions,
  tagLine: TagLine,
  outcome: (record: TaggedRecord, config: Settings) => ParseOutcome,
): ParseOutcome[] {
  return withinInputCap(content, settings(options), (input, config) => {
    const position = locator(input);
    const [records, truncated] = capped(
      splitTaggedRecords(input, tagLine, config.maxRecords),
      config,
    );
    return endOutcomes(
      Array.map(records, (record) => at(outcome(record, config), position(record.offset))),
      truncated,
    );
  });
}

/**
 * A {@link TagLine} reading the tag and the value from a pattern's first two groups.
 *
 * @category internal
 * @since 0.3.1
 */
export const tagLineOf =
  (pattern: RegExp): TagLine =>
  (line) =>
    Option.map(String.match(pattern)(line), (match) => [match[1] ?? "", match[2] ?? ""] as const);
