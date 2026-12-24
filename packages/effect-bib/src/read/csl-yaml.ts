/**
 * The CSL YAML reader: a Pandoc `references:` bibliography or Markdown
 * front matter, the same data as CSL-JSON in YAML form, read with the
 * subset YAML reader in `src/yaml-subset.ts`.
 *
 * @copyright Thomas Foster
 * @module effect-bib/read/csl-yaml
 * @since 0.3.1
 */

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { readYaml } from "../yaml-subset.ts";
import { cslItemOutcomes, readCslItemArray } from "./csl-json.ts";
import { type ParseOptions, type ParseOutcome, settings, withinInputCap } from "./shared.ts";

/** A parsed CSL YAML body: a `references:` mapping (Pandoc's form). */
const decodeCslReferences = Schema.decodeUnknownOption(
  Schema.Struct({ references: Schema.Array(Schema.Json) }),
);

/**
 * Parses CSL YAML — a Pandoc bibliography file, or a Markdown document's
 * front matter, holding `references:` — into per-entry
 * {@link ParseOutcome}s. It is the same data as CSL-JSON in YAML form, read
 * the same way (each item in full with {@link fromCslJson}, the `import`
 * policy on top); a bare top-level list of items is read too. The YAML
 * reader takes the subset bibliographies are written in (block mappings and
 * lists, one-line flow lists, plain, quoted and block scalars, comments);
 * YAML outside it (anchors, aliases, tags), or a document with no
 * references, is one `malformed` outcome. YAML carries no positions here,
 * so the outcomes have none.
 *
 * @example
 * ```ts
 * import * as assert from "node:assert"
 * import { parseCslYaml } from "@thomasfosterau/effect-bib/Parse"
 *
 * const markdown = [
 *   "---",
 *   "title: My paper",
 *   "references:",
 *   "- id: harari2015",
 *   "  type: book",
 *   "  title: 'Sapiens: A Brief History of Humankind'",
 *   "  author:",
 *   "  - family: Harari",
 *   "    given: Yuval Noah",
 *   "  issued:",
 *   "    date-parts: [[2015]]",
 *   "  ISBN: 9780062316097",
 *   "---",
 *   "",
 *   "As @harari2015 argues…",
 * ].join("\n")
 *
 * const [outcome] = parseCslYaml(markdown)
 * const record = outcome.outcome === "parsed" ? outcome.record : undefined
 * assert.strictEqual(record?.title, "Sapiens: A Brief History of Humankind")
 * assert.strictEqual(record?.identifiers.isbn, "9780062316097")
 * assert.deepStrictEqual(record?.issued, { "date-parts": [[2015]] })
 * ```
 *
 * @since 0.1.0
 */
export function parseCslYaml(content: string, options: ParseOptions = {}): ParseOutcome[] {
  return withinInputCap(content, settings(options), (input, config) => {
    const items = Option.flatMap(readYaml(input), (data) =>
      Option.orElse(
        Option.map(decodeCslReferences(data), (body) => body.references),
        () => readCslItemArray(data),
      ),
    );
    return Option.match(items, {
      onNone: (): ParseOutcome[] => [{ outcome: "skipped", reason: "malformed" }],
      onSome: (list) => cslItemOutcomes(list, config),
    });
  });
}
