/**
 * The PubMed / MEDLINE (`.nbib`) reader: a paragraph of `TAG - value` lines
 * per record, on the tagged-line machinery in `./tagged.ts`.
 *
 * @copyright Thomas Foster
 * @module effect-bib/read/medline
 * @since 0.3.1
 */

import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as String from "effect/String";
import { decodeIsbn, decodeIssn } from "../Identifiers.ts";
import { type CslItemType, type CslName, parsePersonName, readCslName } from "../Record.ts";
import {
  firstDecoded,
  type ParseOptions,
  type ParseOutcome,
  type Settings,
  toOutcome,
} from "./shared.ts";
import { type TaggedRecord, parseTagged, tagLineOf, taggedFirst, taggedValues } from "./tagged.ts";

/** A MEDLINE tag line: a tag of up to four characters, padded, then `- ` (`TI  - …`, `PMID- …`). */
const medlineTag = tagLineOf(/^\uFEFF?([A-Z][A-Z0-9]{0,3}) *- ?(.*)$/);

/** A MEDLINE `AID` / `LID` value of one kind (`10.1000/x [doi]`), without its bracket. */
const medlineArticleId = (record: TaggedRecord, kind: string): Option.Option<string> =>
  Array.findFirst(
    [...taggedValues(record, "LID"), ...taggedValues(record, "AID")],
    (value): Option.Option<string> => {
      const match = /^(.*)\[([a-z]+)\]$/.exec(value.trim());
      return match !== null && match[2] === kind
        ? Option.some((match[1] ?? "").trimEnd())
        : Option.none();
    },
  );

/** A MEDLINE record's CSL type: a journal article, else a chapter (a title in a book), else a book. */
function medlineType(record: TaggedRecord): CslItemType {
  if (Option.isSome(taggedFirst(record, "JT")) || Option.isSome(taggedFirst(record, "TA")))
    return "article-journal";
  const inBook = Option.isSome(taggedFirst(record, "BTI"));
  if (inBook && Option.isSome(taggedFirst(record, "TI"))) return "chapter";
  return inBook ? "book" : "document";
}

/**
 * A MEDLINE short name (`AU` / `ED`): the family name, then the initials
 * (`Doe JA`, `van der Berg A`). Anything else is read as a display name.
 */
function medlineShortName(value: string): Option.Option<CslName> {
  return Option.match(String.match(/^(.+)\s([A-Z]{1,4})$/)(value.trim()), {
    onNone: () => parsePersonName(value),
    onSome: (match) => readCslName({ family: (match[1] ?? "").trimEnd(), given: match[2] ?? "" }),
  });
}

/** MEDLINE names: the full forms (`FAU` / `FED`, `Family, Given`) when present, else the short ones. */
function medlineNames(
  record: TaggedRecord,
  full: string,
  short: string,
  maxAuthors: number,
): CslName[] {
  const people = taggedValues(record, full);
  const named = Array.isReadonlyArrayNonEmpty(people)
    ? Array.filterMap(people, (value): Result.Result<CslName, void> =>
        Result.fromOption(parsePersonName(value), () => undefined),
      )
    : Array.filterMap(taggedValues(record, short), (value): Result.Result<CslName, void> =>
        Result.fromOption(medlineShortName(value), () => undefined),
      );
  return named.slice(0, maxAuthors);
}

/** Maps one MEDLINE record to a {@link ParseOutcome}. */
function medlineOutcome(record: TaggedRecord, config: Settings): ParseOutcome {
  const type = medlineType(record);
  const corporate = taggedValues(record, "CN");
  const pmid = taggedFirst(record, "PMID");
  return toOutcome(
    {
      type: Option.some(type),
      title: Option.firstSomeOf([taggedFirst(record, "TI"), taggedFirst(record, "BTI")]),
      subtitle: Option.none(),
      year: Option.flatMap(taggedFirst(record, "DP"), (date) =>
        Option.fromNullishOr(/\d{4}/.exec(date)?.[0]),
      ),
      publisher: taggedFirst(record, "PB"),
      containerTitle:
        type === "chapter"
          ? taggedFirst(record, "BTI")
          : Option.firstSomeOf([taggedFirst(record, "JT"), taggedFirst(record, "TA")]),
      volume: taggedFirst(record, "VI"),
      issue: taggedFirst(record, "IP"),
      page: taggedFirst(record, "PG"),
      isbn: firstDecoded(taggedValues(record, "ISBN"), decodeIsbn),
      issn: firstDecoded(
        taggedValues(record, "IS").map((value) => value.split(/\s/)[0] ?? ""),
        decodeIssn,
      ),
      doi: medlineArticleId(record, "doi"),
      pmid,
      pmcid: taggedFirst(record, "PMC"),
      arxiv: Option.none(),
      id: pmid,
      citationKey: Option.none(),
      names: [
        ...medlineNames(record, "FAU", "AU", config.maxAuthors),
        ...Array.filterMap(corporate, (name): Result.Result<CslName, void> =>
          Result.fromOption(readCslName({ literal: name }), () => undefined),
        ),
      ].slice(0, config.maxAuthors),
      editors: medlineNames(record, "FED", "ED", config.maxAuthors),
    },
    "medline",
    config,
  );
}

/**
 * Parses a PubMed / MEDLINE file (`.nbib`, PubMed's "Citation manager"
 * export) into per-record {@link ParseOutcome}s. A record is a paragraph of
 * `TAG - value` lines (a tag of up to four letters, padded to four), a value
 * continuing on lines indented six spaces. It maps `TI` (or a book's `BTI`)
 * to the title, `FAU` / `AU` and `CN` to authors, `FED` / `ED` to editors,
 * `JT` (or `TA`) to the journal, `VI`, `IP`, `PG`, the year of `DP`, `PB`,
 * the `[doi]` of `LID` / `AID` to the DOI, `IS` and `ISBN` to the ISSN and
 * ISBN, and `PMID` / `PMC` to the record's `id` and identifiers. Each outcome
 * carries the position of its record's first line; records are stamped
 * `provenance.source: "medline"`.
 *
 * @since 0.1.0
 */
export function parseMedline(content: string, options: ParseOptions = {}): ParseOutcome[] {
  return parseTagged(content, options, medlineTag, medlineOutcome);
}
