/**
 * The decoders and record policy the YAML readers share. Internal.
 *
 * @module effect-bib/yaml/values
 * @since 0.6.0
 */

import * as Arr from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { ParseOutcome, Settings } from "../read/shared.ts";
import { type BiblioRecord, sanitiseText } from "../Record.ts";

/**
 * A sanitised string or finite number from an upstream field.
 *
 * @category internal
 * @since 0.6.0
 */
export function cleanText(
  value: Option.Option<string | number>,
  maxLength: number,
): Option.Option<string> {
  return Option.flatMap(value, (text) => sanitiseText(String(text), maxLength));
}

/**
 * One defined JSON object entry, or no entries.
 *
 * @category internal
 * @since 0.6.0
 */
export function entry(
  key: string,
  value: Option.Option<Schema.Json>,
): Array<readonly [string, Schema.Json]> {
  return Arr.fromOption(Option.map(value, (json) => [key, json] as const));
}

/**
 * One sanitised text entry, or no entries.
 *
 * @category internal
 * @since 0.6.0
 */
export function textEntry(
  key: string,
  value: Option.Option<string | number>,
  maxLength: number,
): Array<readonly [string, Schema.Json]> {
  return entry(key, cleanText(value, maxLength));
}

/**
 * A record under the import policy: outside `lenient` mode it needs a title and an ISBN or DOI.
 *
 * @category internal
 * @since 0.6.0
 */
export function underPolicy(record: BiblioRecord, config: Settings): ParseOutcome {
  const { isbn, doi } = record.identifiers;
  if (!config.lenient && record.title === undefined)
    return { outcome: "skipped", reason: "no-title" };
  if (!config.lenient && isbn === undefined && doi === undefined)
    return { outcome: "skipped", reason: "no-identifier" };
  return { outcome: "parsed", record };
}
