/**
 * The Refer / EndNote tagged reader: a paragraph of `%X value` lines per
 * record, on the tagged-line machinery in `./tagged.ts`. `REFER_TYPES` is
 * shared with the `./Xml` entry's EndNote XML reader.
 *
 * @copyright Thomas Foster
 * @module effect-bib/read/refer
 * @since 0.3.1
 */

import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import { decodeIsbn, decodeIssn } from "../Identifiers.ts";
import type { CslItemType } from "../Record.ts";
import {
  firstDecoded,
  type ParseOptions,
  type ParseOutcome,
  type Settings,
  toOutcome,
} from "./shared.ts";
import { risNames } from "./ris.ts";
import { type TaggedRecord, parseTagged, tagLineOf, taggedFirst, taggedValues } from "./tagged.ts";

/** A Refer tag line: `%` and one character (`%A`, `%0`, `%@`), a space, the value. */
const referTag = tagLineOf(/^\uFEFF?%(\S)(?: (.*))?$/);

/**
 * EndNote's reference types (Refer's `%0`, EndNote XML's `ref-type`) → CSL item types.
 *
 * @category internal
 * @since 0.3.0
 */
export const REFER_TYPES = HashMap.fromIterable<string, CslItemType>([
  ["journal article", "article-journal"],
  ["magazine article", "article-magazine"],
  ["newspaper article", "article-newspaper"],
  ["book", "book"],
  ["edited book", "book"],
  ["electronic book", "book"],
  ["book section", "chapter"],
  ["conference paper", "paper-conference"],
  ["conference proceedings", "paper-conference"],
  ["thesis", "thesis"],
  ["report", "report"],
  ["web page", "webpage"],
  ["dataset", "dataset"],
  ["encyclopedia", "entry-encyclopedia"],
  ["dictionary", "entry-dictionary"],
  ["patent", "patent"],
]);

/** A Refer record's CSL type: its `%0` when known, else a journal article for a `%J`, a chapter for a `%B`, else from its identifier. */
function referType(record: TaggedRecord): Option.Option<CslItemType> {
  return Option.firstSomeOf([
    Option.flatMap(taggedFirst(record, "0"), (type) =>
      HashMap.get(REFER_TYPES, type.trim().toLowerCase()),
    ),
    Option.as(taggedFirst(record, "J"), "article-journal" as const),
    Option.as(taggedFirst(record, "B"), "chapter" as const),
  ]);
}

/** Maps one Refer record to a {@link ParseOutcome}. */
function referOutcome(record: TaggedRecord, config: Settings): ParseOutcome {
  const key = Option.firstSomeOf([taggedFirst(record, "F"), taggedFirst(record, "L")]);
  const serials = taggedValues(record, "@").flatMap((value) => value.split(/[\s,;]+/));
  return toOutcome(
    {
      type: referType(record),
      title: taggedFirst(record, "T"),
      subtitle: Option.none(),
      year: Option.flatMap(taggedFirst(record, "D"), (date) =>
        Option.fromNullishOr(/\d{4}/.exec(date)?.[0]),
      ),
      publisher: taggedFirst(record, "I"),
      containerTitle: Option.firstSomeOf([taggedFirst(record, "J"), taggedFirst(record, "B")]),
      volume: taggedFirst(record, "V"),
      issue: taggedFirst(record, "N"),
      page: taggedFirst(record, "P"),
      isbn: firstDecoded(serials, decodeIsbn),
      issn: firstDecoded(serials, decodeIssn),
      doi: taggedFirst(record, "R"),
      pmid: Option.none(),
      pmcid: Option.none(),
      arxiv: Option.none(),
      id: key,
      citationKey: key,
      names: risNames(taggedValues(record, "A"), config.maxAuthors),
      editors: risNames(taggedValues(record, "E"), config.maxAuthors),
    },
    "refer",
    config,
  );
}

/**
 * Parses a Refer / EndNote tagged file into per-record {@link ParseOutcome}s.
 * A record is a paragraph of `%X value` lines; a line without a tag
 * continues the previous value. It maps `%0` (EndNote's reference type) to
 * the CSL type, `%T` to the title, `%A` / `%E` to authors and editors, `%J`
 * (or `%B`, a book's title) to the container, `%V`, `%N`, `%P`, the year of
 * `%D`, `%I`, `%@` to the ISBN and ISSN, `%R` to the DOI, and `%F` (or
 * `%L`) to the record's `id` and `citation-key`. Each outcome carries the
 * position of its record's first line; records are stamped
 * `provenance.source: "refer"`.
 *
 * @since 0.1.0
 */
export function parseRefer(content: string, options: ParseOptions = {}): ParseOutcome[] {
  return parseTagged(content, options, referTag, referOutcome);
}
