/**
 * Hayagriva, the YAML bibliography format of Typst: `parseHayagriva` and
 * `toHayagriva`.
 *
 * @module effect-bib/yaml/hayagriva
 * @since 0.6.0
 */

// The experimental Yaml module is this entry point's reason to exist; CI pins a tested effect minor.
// @effect-diagnostics experimentalApiUsage:off
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import {
  capped,
  endOutcomes,
  type ParseOptions,
  type ParseOutcome,
  settings,
  withinInputCap,
  skipped,
} from "../read/shared.ts";
import type { BiblioRecord } from "../Record.ts";
import { citationKeys } from "../write/keys.ts";
import { writeYamlMapping } from "../yaml-subset.ts";
import { entryOutcome } from "./hayagriva/read.ts";
import { entryJson } from "./hayagriva/write.ts";
import { parseYamlDocument } from "./parse.ts";

const decodeRoot = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown));

/**
 * Parses a Hayagriva file, the YAML bibliography format of Typst, into one
 * outcome per entry. An entry's key becomes the record's `id` and
 * `citation-key`; its parents become the container, collection, event,
 * `source` and `original-*` variables, and decide the CSL type (an `article`
 * in a `periodical` is an `article-journal`). Parents CSL has no variables
 * for, and fields it has none for, survive in `extra` under `hayagriva.*`.
 *
 * Case-protected text (`{…}`, `verbatim: true`) is plain text, or CSL's
 * `nocase` span with `bibtexMarkup: true`. The default `import` mode needs a
 * title and an ISBN or DOI, so read a document's bibliography with
 * `mode: "lenient"`. Total and bounded by `ParseOptions`: a file that is not
 * a YAML mapping, or repeats a key, is one `malformed` outcome, as is a scalar
 * with a run of more than 256 digits — no Hayagriva value is a number that
 * long — refused before decoding so a long digit run cannot make the YAML
 * decoder's number check take quadratic time.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import { parseHayagriva } from "@thomasfosterau/effect-bib/Yaml"
 *
 * const [outcome] = parseHayagriva([
 *   "kinetics:",
 *   "  type: Article",
 *   "  title: Kinetics and luminescence",
 *   '  author: ["Doan, T. D.", "Haug, Hartmut"]',
 *   "  serial-number: { doi: 10.1103/PhysRevB.102.165126 }",
 *   "  parent: { type: Periodical, title: Physical Review B, volume: 102 }",
 * ].join("\n"))
 *
 * const record = outcome.outcome === "parsed" ? outcome.record : undefined
 * assert.strictEqual(record?.type, "article-journal")
 * assert.strictEqual(record?.["citation-key"], "kinetics")
 * assert.strictEqual(record?.["container-title"], "Physical Review B")
 * assert.strictEqual(record?.volume, "102")
 * ```
 *
 * @since 0.6.0
 */
export function parseHayagriva(content: string, options: ParseOptions = {}): ParseOutcome[] {
  return withinInputCap(content, settings(options), (input, config) => {
    const root = Option.flatMap(parseYamlDocument(input), decodeRoot);
    if (Option.isNone(root)) return [skipped("malformed")];
    const [entries, truncated] = capped(Record.toEntries(root.value), config);
    return endOutcomes(
      Array.map(entries, ([key, value]) => entryOutcome(key, { value }, config)),
      truncated,
    );
  });
}

/**
 * Writes records as a Hayagriva file that Typst's `#bibliography` reads.
 * Keys are those of {@link citationKeys}, as in `toBibtex`. A record's
 * container, collection, event and original variables become `parent`
 * entries, and `nocase` spans become `{…}`.
 *
 * Typst rejects a whole file for one field it cannot read, so a value that
 * does not fit its field is left out: a date with no year, a relative URL, a
 * page count that is not a number. Hayagriva has fewer types than CSL, so
 * some read back as a near one (`dataset` as `software`). A date range keeps
 * its start. No records give the empty string.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import { fromCslJson } from "@thomasfosterau/effect-bib/Record"
 * import { toHayagriva } from "@thomasfosterau/effect-bib/Yaml"
 *
 * const record = fromCslJson({
 *   id: "moore56",
 *   type: "chapter",
 *   title: "Gedanken-experiments on Sequential Machines",
 *   author: [{ family: "Moore", given: "Edward F." }],
 *   issued: { "date-parts": [[1956, 4]] },
 *   page: "129-153",
 *   "container-title": "Automata Studies",
 * })
 *
 * assert.strictEqual(
 *   toHayagriva([record]),
 *   [
 *     "moore56:",
 *     '  type: "chapter"',
 *     '  title: "Gedanken-experiments on Sequential Machines"',
 *     '  author: "Moore, Edward F."',
 *     '  date: "1956-04"',
 *     '  page-range: "129-153"',
 *     "  parent:",
 *     '    type: "book"',
 *     '    title: "Automata Studies"',
 *     "",
 *   ].join("\n"),
 * )
 * ```
 *
 * @since 0.6.0
 */
export function toHayagriva(records: readonly BiblioRecord[]): string {
  // One mapping per entry: a single object would move keys that look like integers to the front.
  return Array.map(
    Array.zip(citationKeys(records), records),
    ([key, record]) => `${writeYamlMapping({ [key]: entryJson(record) }).join("\n")}\n`,
  ).join("");
}
