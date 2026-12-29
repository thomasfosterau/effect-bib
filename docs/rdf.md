# RDF interop (`./rdf`)

The `./rdf` entry point is the RDF half of the toolkit, built on [`@thomasfosterau/effect-rdf`](https://github.com/thomasfosterau/effect-rdf) (an optional peer, with `@thomasfosterau/effect-xml` for the RDF/XML and RDFa paths). It keeps the root entry free of both: import it only where you need it.

```bash
pnpm add @thomasfosterau/effect-bib @thomasfosterau/effect-rdf @thomasfosterau/effect-xml effect
```

```ts
import * as Effect from "effect/Effect";
import { Dataset, Zotero } from "@thomasfosterau/effect-bib/rdf";
import { Record } from "@thomasfosterau/effect-bib";

const record = Record.fromCslJson({
  type: "article-journal",
  title: "…",
  DOI: "10.1038/nature12373",
});

// Publish as Turtle or JSON-LD, and read any linked-data source back.
const turtle = Effect.runSync(Dataset.toTurtle([record]));
const jsonLd = Effect.runSync(Dataset.toJsonLd([record]));
const outcomes = Effect.runSync(Dataset.fromTurtle(turtle, { source: "csl-json" }));

// Zotero RDF (RDF/XML) import and export.
const items = Effect.runSync(Zotero.parseZoteroRdf(zoteroRdfText, { source: "csl-json" }));
const rdfXml = Effect.runSync(Zotero.toZoteroRdf([record]));
```

- `Dataset` maps `BiblioRecord` ↔ RDF `Dataset` over BIBO, FaBiO, Dublin Core terms, PRISM and schema.org (`recordToDataset`, `recordFromDataset`, `recordsFromDataset`, `toTurtle` / `fromTurtle`, `toJsonLd` / `fromJsonLd`). Every record is described as a `schema:Dataset` node; its DOI gives the subject IRI (`https://doi.org/<doi>`).
- `Shacl` validates emitted datasets against a built-in shapes graph (`validateDataset`, `conformsToShacl`, `parseShacl`, `biblioShacl`).
- `Doi` negotiates DOI metadata as `text/turtle` or `application/ld+json` (`lookupDoiTurtle`, `lookupDoiJsonLd`), under the same request policy as `byDoiCsl` in `./Sources`.
- `Embedded` reads a page's RDFa, Microdata and JSON-LD blocks (`parseEmbeddedRdf`, `embeddedRdfRecords`, `extractEmbeddedRdf`).

All readers are total: malformed input is a `skipped` outcome, never a throw, and the shared input / record caps apply.
