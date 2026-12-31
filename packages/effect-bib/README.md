# `@thomasfosterau/effect-bib`

Bibliographic toolkit on Effect: CSL-JSON records as Effect Schema, checksummed ISBN / DOI / ISSN / ORCID identifiers, BibTeX / RIS / CSV / CSL-JSON / CSL YAML / CITATION.cff / Hayagriva parsing and BibTeX / BibLaTeX / RIS / CSL YAML / CITATION.cff / Hayagriva writing, same-work dedup scoring, APA / Vancouver / Chicago rendering, and Crossref / OpenAlex / OpenLibrary / PubMed lookup over Effect's `HttpClient`.

> [!CAUTION]
> Experimental and pre-1.0, largely written with Claude Code. The API may change between minor versions.

## Install

```bash
pnpm add @thomasfosterau/effect-bib @thomasfosterau/effect-parse effect
```

Peers: `effect` `^4.0.6`, and [`@thomasfosterau/effect-parse`](https://github.com/thomasfosterau/effect-parse) `^0.4.1 || ^0.5.0 || ^0.6.0 || ^0.7.0 || ^0.8.0 || ^0.9.0 || ^0.10.0 || ^0.11.0` (the BibTeX scanner's combinators) as an optional peer: the root entry needs it; the modules marked "`effect` only" below, imported by their subpath, do not. [`@thomasfosterau/effect-rdf`](https://github.com/thomasfosterau/effect-rdf) `^0.8.0` and [`@thomasfosterau/effect-xml`](https://github.com/thomasfosterau/effect-xml) `^0.9.0` are likewise optional peers, needed only by `./rdf`.

## Example

```ts
import * as assert from "node:assert";
import * as Option from "effect/Option";
import { Identifiers, Record, Render } from "@thomasfosterau/effect-bib";

// A proven identifier is a distinct type from the string it came from.
assert.strictEqual(Option.getOrNull(Identifiers.decodeIsbn("0-06-231609-5")), "9780062316097");

// Any CSL-JSON item decodes, never throwing; the ISBN is checksummed into its branded slot.
const record = Record.fromCslJson({ type: "book", title: "Sapiens", ISBN: "9780062316097" });

// Rendering is a pure function of (record, style, locale).
assert.strictEqual(Render.renderReference(record, { style: Render.apaStyle }), "(n.d.). Sapiens.");
```

## Entry points

| Subpath | Root namespace | Imports | Contents |
| --- | --- | --- | --- |
| `./Record` | `Record` | `effect` only | `BiblioRecord` and its CSL schemas, provenance, `toCslJson` / `fromCslJson`, and the name, date and sanitising helpers |
| `./Identifiers` | `Identifiers` | `effect` only | The ISBN, DOI, ISSN, ORCID, PMID, PMCID and arXiv brands and their decoders |
| `./Parse` | `Parse` | `effect`, `@thomasfosterau/effect-parse` | The file parsers and `detectFormat` |
| `./Streaming` | `Streaming` | `effect`, `@thomasfosterau/effect-parse` | The same parsers as an `Effect` and a `Stream` |
| `./Write` | `Write` | `effect`, `@thomasfosterau/effect-parse` | The BibTeX, RIS and CSL YAML writers and citation keys |
| `./Render` | `Render` | `effect` only | References, bibliographies, citations, rich text and the built-in styles |
| `./CitationSyntax` | `CitationSyntax` | `effect`, `@thomasfosterau/effect-parse` | The Pandoc and LaTeX citation readers |
| `./Dedup` | `Dedup` | `effect` only | Same-work scoring |
| `./Embedded` | `Embedded` | `effect` only | The citation metadata in a web page |
| `./Highlights` | `Highlights` | `effect` only | Kindle and Readwise reading highlights |
| `./Sources` | none | `effect/http` | The `BiblioLookup` service and its layers, the per-source lookup functions and response schemas, the typed errors |
| `./Xml` | none | `effect/encoding/Xml` (experimental) | The EndNote XML and MODS parsers |
| `./Yaml` | none | `effect/encoding/Yaml` (experimental) | The CITATION.cff 1.2.0 and Hayagriva readers and writers |
| `./rdf` | none | `@thomasfosterau/effect-rdf`, `@thomasfosterau/effect-xml` (optional peers), `effect/http` | Zotero RDF import/export, `BiblioRecord` ↔ `Dataset` mappings as JSON-LD / Turtle with SHACL validation, DOI content negotiation for `text/turtle` and `application/ld+json`, RDFa / Microdata page metadata |

The root (`.`) exports every module with a namespace above, and is safe in a browser. `./record`, `./sources`, `./xml` and `./yaml` are the old names of `./Record` with `./Identifiers`, `./Sources`, `./Xml` and `./Yaml`; they are deprecated and go in the next minor version.

## Links

- Guides: [records and identifiers](https://github.com/thomasfosterau/effect-bib/blob/trunk/docs/records.md), [parsing and writing](https://github.com/thomasfosterau/effect-bib/blob/trunk/docs/parsing.md), [rendering and citations](https://github.com/thomasfosterau/effect-bib/blob/trunk/docs/rendering.md), [dedup](https://github.com/thomasfosterau/effect-bib/blob/trunk/docs/dedup.md), [lookup](https://github.com/thomasfosterau/effect-bib/blob/trunk/docs/lookup.md), [RDF interop](https://github.com/thomasfosterau/effect-bib/blob/trunk/docs/rdf.md), [compatibility and scope](https://github.com/thomasfosterau/effect-bib/blob/trunk/docs/compatibility.md)
- API reference: the per-export doc comments (hover in your editor, or [the source](https://github.com/thomasfosterau/effect-bib/blob/trunk/packages/effect-bib/src))
- [Changelog](https://github.com/thomasfosterau/effect-bib/blob/trunk/packages/effect-bib/CHANGELOG.md), [security policy](https://github.com/thomasfosterau/effect-bib/blob/trunk/docs/SECURITY.md), [contributing](https://github.com/thomasfosterau/effect-bib/blob/trunk/docs/CONTRIBUTING.md), [MIT licence](https://github.com/thomasfosterau/effect-bib/blob/trunk/LICENSE)
