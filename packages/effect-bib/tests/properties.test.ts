import { it } from "@effect/vitest";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { describe } from "vite-plus/test";
import {
  decodeArxiv,
  decodeDoi,
  decodeIsbn,
  decodeIssn,
  decodeOrcid,
  decodePmcid,
  decodePmid,
} from "@thomasfosterau/effect-bib/Identifiers";
import { parseBibtex } from "@thomasfosterau/effect-bib/Parse";
import {
  BiblioRecord as BiblioRecordSchema,
  fromCslJson,
  toCslJson,
} from "@thomasfosterau/effect-bib/Record";

const decoders = [
  decodeIsbn,
  decodeDoi,
  decodeIssn,
  decodeOrcid,
  decodePmid,
  decodePmcid,
  decodeArxiv,
] as const;

describe("total untrusted-input properties", () => {
  it.prop(
    "every identifier decoder returns an Option for arbitrary text",
    [Schema.String],
    ([value]) => decoders.every((decode) => Option.isOption(decode(value))),
    { arbitrary: { runs: 100, size: 20, seed: 216 } },
  );

  it.prop(
    "BibTeX parsing is total and bounded for arbitrary text",
    [Schema.String],
    ([value]) => {
      const outcomes = parseBibtex(value, {
        mode: "lenient",
        maxInputLength: 1024,
        maxRecords: 32,
      });
      return outcomes.length <= 33;
    },
    { arbitrary: { runs: 50, size: 10, seed: 217 } },
  );
});

describe("BiblioRecord round-trip properties", () => {
  it.prop(
    "the persisted wire shape round-trips exactly",
    [BiblioRecordSchema],
    ([record]) => {
      const persisted = Schema.encodeSync(BiblioRecordSchema)(record);
      const decoded = Schema.decodeOption(BiblioRecordSchema)(persisted);
      return Option.isSome(decoded) && Equal.equals(decoded.value, record);
    },
    { arbitrary: { runs: 20, size: 2, seed: 218 } },
  );

  it.prop(
    "the CSL projection always decodes to a schema-valid record",
    [BiblioRecordSchema],
    ([record]) => Schema.is(BiblioRecordSchema)(fromCslJson(toCslJson(record))),
    { arbitrary: { runs: 20, size: 2, seed: 219 } },
  );
});
