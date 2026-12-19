/**
 * The Zotero / CSL-JSON reader, and the CSL-item reading it shares with the
 * CSL YAML reader (`cslItemOutcomes`): each item read in full with
 * `fromCslJson`, the `import` policy on top.
 *
 * @copyright Thomas Foster
 * @module effect-bib/read/csl-json
 * @since 0.3.1
 */

import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as Schema from "effect/Schema";
import { type BiblioRecord, type CslItemType, fromCslJson, isCslItemType } from "../record.ts";
import {
  capped,
  endOutcomes,
  type ParseOptions,
  type ParseOutcome,
  type Settings,
  settings,
  withinInputCap,
} from "./shared.ts";

/**
 * Parses a Zotero / CSL-JSON export into per-entry {@link ParseOutcome}s.
 * Accepts a top-level array of item objects or a `{ items: [...] }`
 * envelope. Invalid JSON yields a single `malformed` outcome; a non-object
 * item is skipped as `malformed`. Each item is read in full with
 * {@link fromCslJson}, so importing a file is no lossier than decoding one
 * item; in `import` mode the policy then applies (a title and an ISBN or
 * DOI), and an item with no valid `type` is typed by its identifier (an
 * ISBN → `book`, a DOI → `article-journal`). JSON carries no positions, so
 * these outcomes have none.
 *
 * @since 0.1.0
 */
export function parseZoteroJson(content: string, options: ParseOptions = {}): ParseOutcome[] {
  return withinInputCap(content, settings(options), (input, config) => {
    const data = decodeJsonBody(input);
    if (Option.isNone(data)) return [{ outcome: "skipped", reason: "malformed" }];
    return cslItemOutcomes(
      Option.getOrElse(
        Option.orElse(decodeCslItemArray(data.value), () =>
          Option.map(decodeCslEnvelope(data.value), (envelope) => envelope.items),
        ),
        (): readonly Schema.Json[] => [],
      ),
      config,
    );
  });
}

/**
 * The outcomes of a list of CSL items (from CSL-JSON or CSL YAML), up to the record cap.
 *
 * @category internal
 * @since 0.3.1
 */
export function cslItemOutcomes(all: readonly Schema.Json[], config: Settings): ParseOutcome[] {
  const [items, truncated] = capped(all, config);
  const outcomes = Arr.map(items, (item): ParseOutcome => {
    if (!P.isObjectOrArray(item)) return { outcome: "skipped", reason: "malformed" };
    const record = fromCslJson(item, config);
    if (config.lenient) return { outcome: "parsed", record };
    const declared = Option.filter(
      Option.flatMap(decodeTypedItem(item), (typed) => Option.fromUndefinedOr(typed.type)),
      isCslItemType,
    );
    return cslImportOutcome(record, declared);
  });
  return endOutcomes(outcomes, truncated);
}

/** An item object's `type` member, when it is text. */
const decodeTypedItem = Schema.decodeUnknownOption(
  Schema.Struct({ type: Schema.optional(Schema.String) }),
);

/**
 * Applies the import policy to a CSL item read in full: a title and an ISBN
 * or DOI, and a type from the identifier when the item declared none.
 */
function cslImportOutcome(
  record: BiblioRecord,
  declared: Option.Option<CslItemType>,
): ParseOutcome {
  if (record.title === undefined) return { outcome: "skipped", reason: "no-title" };
  const { isbn, doi } = record.identifiers;
  if (isbn === undefined && doi === undefined)
    return { outcome: "skipped", reason: "no-identifier" };
  const type = Option.getOrElse(declared, (): CslItemType =>
    isbn !== undefined ? "book" : "article-journal",
  );
  return { outcome: "parsed", record: { ...record, type } };
}

/** Decodes an untrusted JSON document body; `None` when the text is not JSON. */
const decodeJsonBody = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));

/** A parsed CSL body that is a bare array of items. */
const decodeCslItemArray = Schema.decodeUnknownOption(Schema.Array(Schema.Json));

/**
 * A parsed CSL body as a bare top-level array of items, for the CSL YAML
 * reader; `None` when the body is not one.
 *
 * @category internal
 * @since 0.3.1
 */
export function readCslItemArray(data: Schema.Json): Option.Option<readonly Schema.Json[]> {
  return decodeCslItemArray(data);
}

/** A parsed CSL body that is a `{ items: [...] }` envelope. */
const decodeCslEnvelope = Schema.decodeUnknownOption(
  Schema.Struct({ items: Schema.Array(Schema.Json) }),
);
