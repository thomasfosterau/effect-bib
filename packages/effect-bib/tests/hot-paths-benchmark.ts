import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { parseBibtex, parseCsv, parseRis, parseZoteroJson } from "@thomasfosterau/effect-bib/Parse";
import { fromCslJson, MAX_AUTHORS, MAX_TEXT_FIELD_LENGTH } from "@thomasfosterau/effect-bib/Record";
import {
  apaStyle,
  bibliographyToText,
  renderBibliography,
  renderReferenceRich,
  toHtml,
} from "@thomasfosterau/effect-bib/Render";
import { parseBibliographicStream } from "../src/Streaming.ts";
import { decodeLatex } from "../src/bibtex/latex.ts";
import { mapBibtexEntries } from "../src/bibtex/fields.ts";
import { scanBibtex } from "../src/bibtex/scan.ts";

const COUNT = 250;
const BIBTEX = Array.makeBy(
  COUNT,
  (index) =>
    `@article{key${index}, title={An {\\emph{important}} result about $\\alpha$ ${index}}, author={Ray, Oakley S. and Harari, Yuval Noah}, journal={Journal of Examples}, year={2004}, volume={42}, number={3}, pages={${index + 1}--${index + 20}}, doi={10.1000/example${index}}, note={${"benchmark text ".repeat(20)}}}`,
).join("\n");
const RIS = Array.makeBy(
  COUNT,
  (index) =>
    `TY  - JOUR\nID  - key${index}\nTI  - An important result ${index}\nAU  - Ray, Oakley S.\nAU  - Harari, Yuval Noah\nJO  - Journal of Examples\nPY  - 2004\nVL  - 42\nIS  - 3\nSP  - ${index + 1}\nEP  - ${index + 20}\nDO  - 10.1000/example${index}\nER  - `,
).join("\n");
const CSV = [
  "key,title,author,year,publisher,doi",
  ...Array.makeBy(
    COUNT,
    (index) =>
      `key${index},An important result ${index},"Ray, Oakley S. and Harari, Yuval Noah",2004,Example Press,10.1000/example${index}`,
  ),
].join("\n");
const CSL_ITEMS = Array.makeBy(COUNT, (index) => ({
  id: `key${index}`,
  type: "article-journal",
  title: `An important result ${index}`,
  author: [
    { family: "Ray", given: "Oakley S." },
    { family: "Harari", given: "Yuval Noah" },
  ],
  "container-title": "Journal of Examples",
  issued: { "date-parts": [[2004]] },
  volume: "42",
  issue: "3",
  page: `${index + 1}-${index + 20}`,
  DOI: `10.1000/example${index}`,
}));
const CSL_JSON = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown))(CSL_ITEMS);
const RECORDS = Array.map(CSL_ITEMS, (item) => fromCslJson(item));
const SCANNED = scanBibtex(BIBTEX, COUNT + 1, BIBTEX.length).entries;
const CHUNKS = Array.makeBy(Math.ceil(BIBTEX.length / 4096), (index) =>
  BIBTEX.slice(index * 4096, (index + 1) * 4096),
);
const LATEX = Array.makeBy(
  100,
  (index) => `An {\\emph{important}} result about $\\alpha$ ${index} with \\textbf{bold text}.`,
).join(" ");
const OPTIONS = { mode: "lenient" } as const;

const measure = (name: string, run: () => void): void => {
  Array.forEach(Array.range(1, 2), () => {
    run();
  });
  const samples = Array.map(Array.range(1, 7), () => {
    const start = performance.now();
    run();
    return performance.now() - start;
  });
  const mean = Array.reduce(samples, 0, (total, sample) => total + sample) / samples.length;
  process.stdout.write(
    `${name}\tmean=${mean.toFixed(3)}ms\tmin=${Math.min(...samples).toFixed(3)}ms\tmax=${Math.max(...samples).toFixed(3)}ms\tsamples=${samples.length}\n`,
  );
};

measure("scanBibtex", () => scanBibtex(BIBTEX, COUNT + 1, BIBTEX.length));
measure("decodeLatex", () => decodeLatex(LATEX));
measure("mapBibtexEntries", () =>
  mapBibtexEntries(SCANNED, {
    maxFieldLength: MAX_TEXT_FIELD_LENGTH,
    maxAuthors: MAX_AUTHORS,
    maxInputLength: BIBTEX.length,
    cslMarkup: false,
  }),
);
measure("parseBibtex", () => parseBibtex(BIBTEX, OPTIONS));
measure("parseRis", () => parseRis(RIS, OPTIONS));
measure("parseCsv", () => parseCsv(CSV, OPTIONS));
measure("parseZoteroJson", () => parseZoteroJson(CSL_JSON, OPTIONS));
measure("parseBibliographicStream", () =>
  Exit.match(
    Effect.runSyncExit(
      Stream.runCollect(parseBibliographicStream(Stream.fromIterable(CHUNKS), "bibtex", OPTIONS)),
    ),
    {
      onSuccess: () => undefined,
      onFailure: (cause) => {
        throw Cause.squash(cause);
      },
    },
  ),
);
measure("renderBibliography", () =>
  bibliographyToText(renderBibliography(RECORDS, { style: apaStyle })),
);
measure("renderReferenceRich/toHtml", () =>
  Array.map(RECORDS, (record) => toHtml(renderReferenceRich(record, { style: apaStyle }))),
);
