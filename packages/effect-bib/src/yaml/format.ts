/**
 * The `./Yaml` formats as a set: their names, dispatch and detection.
 *
 * @module effect-bib/yaml/format
 * @since 0.6.0
 */

import * as Array from "effect/Array";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { ParseOptions, ParseOutcome } from "../read/shared.ts";
import { parseCff } from "./cff.ts";
import { parseHayagriva } from "./hayagriva.ts";
import { knownType } from "./hayagriva/types.ts";

/**
 * The runtime schema for {@link YamlImportFormat}.
 *
 * @since 0.4.0
 */
export const YamlImportFormat = Schema.Literals(["cff", "hayagriva"]);

/**
 * The YAML formats this entry reads.
 *
 * @since 0.4.0
 */
export type YamlImportFormat = typeof YamlImportFormat.Type;

/**
 * Parses `content` of a {@link YamlImportFormat} with its own reader.
 *
 * @since 0.4.0
 */
export function parseBibliographicYaml(
  content: string,
  format: YamlImportFormat,
  options: ParseOptions = {},
): ParseOutcome[] {
  return Match.value(format).pipe(
    Match.when("cff", () => parseCff(content, options)),
    Match.when("hayagriva", () => parseHayagriva(content, options)),
    Match.exhaustive,
  );
}

/** How much of the input detection reads. */
const SNIFF_LENGTH = 4096;

/** A `type:` field on an indented line, or in a flow mapping after a top-level key. */
const TYPE_FIELD =
  /^(?:[ \t]+|[^\s#-][^\n{]*:[ \t]*\{[^\n]*?\b)type[ \t]*:[ \t]*["']?([A-Za-z]+)/gm;

/**
 * Guesses the {@link YamlImportFormat} of `content`: `cff` from a top-level
 * `cff-version:` key, `hayagriva` from an entry whose `type` is one of
 * Hayagriva's. Looks at the first 4 KB only; other YAML, including CSL
 * YAML's top-level `references:`, returns `Option.none()`.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import * as Option from "effect/Option"
 * import { detectYamlFormat } from "@thomasfosterau/effect-bib/Yaml"
 *
 * assert.deepStrictEqual(detectYamlFormat("cff-version: 1.2.0\ntitle: T"), Option.some("cff"))
 * assert.deepStrictEqual(detectYamlFormat("doe99:\n  type: Book\n  title: T"), Option.some("hayagriva"))
 * assert.deepStrictEqual(detectYamlFormat("references: []"), Option.none())
 * ```
 *
 * @since 0.4.0
 */
export function detectYamlFormat(content: string): Option.Option<YamlImportFormat> {
  const head = content.replace(/^\uFEFF/, "").slice(0, SNIFF_LENGTH);
  if (/^cff-version\s*:/m.test(head)) return Option.some("cff");
  // CSL YAML is a `references` list, or a bare list, of items with the same field.
  if (/^(?:references\s*:|-\s)/m.test(head)) return Option.none();
  const types = Array.fromIterable(head.matchAll(TYPE_FIELD));
  return Array.some(types, ([, type = ""]) => Option.isSome(knownType(type)))
    ? Option.some("hayagriva")
    : Option.none();
}
