/**
 * `CslStyle` against the CSL project's own test suite, with its locales
 * (`oracles:fetch`; neither is vendored: the suite has no licence, and the
 * locales are CC BY-SA). The tests that don't pass are pinned by name in
 * `fixtures/csl/divergences.json` (`ORACLE_BASELINE=write` rewrites it,
 * `ORACLE_REPORT=<file>` writes what each gave); its README says why.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { it } from "@effect/vitest";
import { describe, expect } from "vite-plus/test";
import { CslLocale, CslStyle, enCslLocale } from "@thomasfosterau/effect-bib/Csl";
import { fromCslJson } from "@thomasfosterau/effect-bib/Record";
import {
  type CitationCluster,
  type Cite,
  LocatorLabel,
  renderCitations,
  toHtml,
} from "@thomasfosterau/effect-bib/Render";

const here = path.dirname(fileURLToPath(import.meta.url));
const oracles = path.join(here, "..", ".oracles", "csl");
const suite = path.join(oracles, "test-suite", "processor-tests", "humans");
const locales = path.join(oracles, "locales");
const baselineFile = path.join(here, "fixtures", "csl", "divergences.json");

const Baseline = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Array(Schema.String)), {
  space: 2,
});

const Text = Schema.Union([Schema.String, Schema.Finite]);

const Item = Schema.Struct({
  id: Text,
  locator: Schema.optional(Text),
  label: Schema.optional(Schema.String),
  prefix: Schema.optional(Schema.String),
  suffix: Schema.optional(Schema.String),
  "suppress-author": Schema.optional(Schema.Unknown),
  "author-only": Schema.optional(Schema.Unknown),
});
const decodeItems = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(Schema.Array(Item))),
);
const Citation = Schema.Struct({
  citationID: Schema.optional(Text),
  citationItems: Schema.Array(Item),
  properties: Schema.optional(Schema.Struct({ noteIndex: Schema.optional(Schema.Finite) })),
});
const Others = Schema.Array(Schema.Tuple([Text, Schema.Finite]));
const decodeSteps = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(Schema.Tuple([Citation, Others, Others]))),
);
const decodeInput = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Array(
      Schema.StructWithRest(Schema.Struct({ id: Schema.optionalKey(Text) }), [
        Schema.Record(Schema.String, Schema.Json),
      ]),
    ),
  ),
);

/** A test's section, such as `RESULT`, if it has it. */
const sectionIn =
  (test: string) =>
  (name: string): Option.Option<string> =>
    Option.map(
      Option.fromNullishOr(
        new RegExp(`>>=+ ${name} =+>>\\r?\\n([\\s\\S]*?)\\r?\\n<<=+ ${name} =+<<`).exec(test),
      ),
      ([, body = ""]) => body.trim(),
    );

const isLocatorLabel = Schema.is(LocatorLabel);

const citeOf = (item: typeof Item.Type): Cite => ({
  id: `${item.id}`,
  ...(item.locator !== undefined && { locator: `${item.locator}` }),
  ...(item.label !== undefined && isLocatorLabel(item.label) && { label: item.label }),
  ...(item.prefix !== undefined && { prefix: item.prefix }),
  ...(item.suffix !== undefined && { suffix: item.suffix }),
  ...(item["suppress-author"] !== undefined && { mode: "suppress-author" as const }),
  ...(item["author-only"] !== undefined && { mode: "author-only" as const }),
});

/** The clusters a test's editing steps leave, in the document's order. */
const clustersAfter = (steps: ReturnType<typeof decodeSteps>): readonly CitationCluster[] => {
  const byId = HashMap.fromIterable(
    Array.map(
      steps,
      ([citation], index) => [`${citation.citationID ?? `#${index}`}`, citation] as const,
    ),
  );
  return Option.match(Array.last(steps), {
    onNone: () => [],
    onSome: ([last, before, after]) => {
      const notes = [
        ...before,
        [last.citationID ?? `#${steps.length - 1}`, last.properties?.noteIndex ?? 0] as const,
        ...after,
      ];
      return Array.getSomes(
        Array.map(notes, ([id, note]) =>
          Option.map(HashMap.get(byId, `${id}`), ({ citationItems }) => ({
            cites: Array.map(citationItems, citeOf),
            ...(note > 0 && { note }),
          })),
        ),
      );
    },
  });
};

/** Text without the differences in how HTML is written: entities, quotes in attributes, space between tags. */
const normal = (html: string): string =>
  html
    .replace(/&#(\d+);/g, (_, code: string) => globalThis.String.fromCodePoint(Number(code)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/>\s+</g, "><")
    .trim();

/** What a test gives, and what it should. */
const outcome = (test: string, locale: CslLocale) =>
  Effect.gen(function* () {
    const section = sectionIn(test);
    const required = (name: string) => Option.getOrElse(section(name), () => "");
    const { citationStyle } = yield* CslStyle.fromXml(required("CSL"), { locale });

    const records = Array.map(
      decodeInput(required("INPUT")),
      (item) => [`${item.id}`, fromCslJson(item)] as const,
    );
    const steps = Option.map(section("CITATIONS"), decodeSteps);
    const ids = Array.map(records, ([id]) => ({ id }));
    const clusters = Option.match(steps, {
      onSome: clustersAfter,
      onNone: () =>
        Option.match(section("CITATION-ITEMS"), {
          onNone: (): readonly CitationCluster[] => [{ cites: ids }],
          onSome: (items) =>
            Array.map(decodeItems(items), (cites) => ({ cites: Array.map(cites, citeOf) })),
        }),
    });
    const rendered = renderCitations(clusters, records, { style: citationStyle, nocite: "*" });
    const expected = required("RESULT");
    if (required("MODE").startsWith("bibliography")) {
      const entries = Array.map(
        rendered.bibliography.entries,
        ({ rich }) => `<div class="csl-entry">${toHtml(rich)}</div>`,
      );
      return {
        actual: normal(`<div class="csl-bib-body">${Array.join(entries, "")}</div>`),
        expected: normal(expected),
      };
    }
    const lines = Array.map(rendered.citations, ({ rich }) => toHtml(rich));
    if (Option.isNone(steps)) {
      return { actual: normal(Array.join(lines, "\n")), expected: normal(expected) };
    }
    // Each line says which citation it is, and only those that changed are there.
    const wanted = Array.filterMap(expected.split("\n"), (line) =>
      Result.fromOption(
        Option.map(
          Option.fromNullishOr(/^(?:>>|\.\.)\[(\d+)\] (.*)$/.exec(line.trim())),
          ([, index = "0", text = ""]) => [Number(index), text] as const,
        ),
        () => line,
      ),
    );
    return {
      actual: normal(
        Array.join(
          Array.map(wanted, ([index]) => lines[index] ?? ""),
          "\n",
        ),
      ),
      expected: normal(
        Array.join(
          Array.map(wanted, ([, text]) => text),
          "\n",
        ),
      ),
    };
  });

const available = fs.existsSync(suite);

describe("the CSL test suite", () => {
  it("was fetched, under CI", () => {
    expect(available || process.env.CI === undefined, "run `vp run oracles:fetch` first").toBe(
      true,
    );
  });

  it.effect.skipIf(!available)("passes every test but the recorded ones", () =>
    Effect.gen(function* () {
      const files = Array.sort(
        Array.filter(fs.readdirSync(suite), (file) => file.endsWith(".txt")),
        Order.String,
      );
      const known = yield* Effect.forEach(
        Array.filter(fs.readdirSync(locales), (file) => file.endsWith(".xml")),
        (file) => CslLocale.fromXml(fs.readFileSync(path.join(locales, file), "utf8")),
        { concurrency: 1 },
      );
      const results = yield* Effect.forEach(
        files,
        (file) => {
          const test = fs.readFileSync(path.join(suite, file), "utf8");
          const [, id = "en-US"] = /default-locale="([^"]+)"/.exec(test) ?? [];
          const locale = Option.getOrElse(CslLocale.resolve(id, known), () => enCslLocale);
          return Effect.map(outcome(test, locale), (each) => ({
            name: file.replace(/\.txt$/, ""),
            ...each,
          }));
        },
        { concurrency: 1 },
      );
      const failing = Array.filter(results, ({ actual, expected }) => actual !== expected);
      if (process.env.ORACLE_REPORT !== undefined) {
        fs.writeFileSync(
          process.env.ORACLE_REPORT,
          Array.join(
            Array.map(
              failing,
              ({ name, actual, expected }) => `## ${name}\n- ${expected}\n+ ${actual}\n`,
            ),
            "\n",
          ),
        );
      }
      const byArea = Array.groupBy(
        Array.map(failing, ({ name }) => name),
        (name) => Option.getOrElse(Array.head(name.split("_")), () => name),
      );
      if (process.env.ORACLE_BASELINE === "write") {
        fs.writeFileSync(baselineFile, `${yield* Schema.encodeEffect(Baseline)(byArea)}\n`);
      }
      const recorded = yield* Schema.decodeEffect(Baseline)(fs.readFileSync(baselineFile, "utf8"));
      expect(byArea).toEqual(recorded);
      expect(results.length).toBeGreaterThan(800);
    }),
  );
});
