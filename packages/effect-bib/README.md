# `@thomasfosterau/effect-bib`

Bibliographic toolkit on Effect: CSL-JSON records as Effect Schema, checksummed ISBN / DOI / ISSN / ORCID identifiers, BibTeX / RIS / CSV / CSL-JSON / CSL YAML / CITATION.cff / Hayagriva parsing and BibTeX / BibLaTeX / RIS / CSL YAML / CITATION.cff / Hayagriva writing, same-work dedup scoring, APA / Vancouver / Chicago rendering, and Crossref / OpenAlex / OpenLibrary / PubMed lookup over Effect's `HttpClient`.

> [!CAUTION]
> Experimental and pre-1.0, largely written with Claude Code. The API may change between minor versions.

## Install

```bash
pnpm add @thomasfosterau/effect-bib @thomasfosterau/effect-parse effect
```

Peers: `effect` `^4.0.6`, and [`@thomasfosterau/effect-parse`](https://github.com/thomasfosterau/effect-parse) `^0.4.1 || ^0.5.0 || ^0.6.0 || ^0.7.0` (the BibTeX scanner's combinators) as an optional peer: the root entry needs it, `./record` does not.

## Example

```ts
import * as assert from "node:assert";
import * as Option from "effect/Option";
import { apaStyle, decodeIsbn, fromCslJson, renderReference } from "@thomasfosterau/effect-bib";

// A proven identifier is a distinct type from the string it came from.
assert.strictEqual(Option.getOrNull(decodeIsbn("0-06-231609-5")), "9780062316097");

// Any CSL-JSON item decodes, never throwing; the ISBN is checksummed into its branded slot.
const record = fromCslJson({ type: "book", title: "Sapiens", ISBN: "9780062316097" });

// Rendering is a pure function of (record, style, locale).
assert.strictEqual(renderReference(record, { style: apaStyle }), "(n.d.). Sapiens.");
```

## Entry points

| Subpath | Imports | Contents |
| --- | --- | --- |
| `.` | `effect`, `@thomasfosterau/effect-parse` (browser-safe) | `BiblioRecord` and the CSL-JSON interop, identifier brands and decoders, file parsers and writers, reading-highlight parsers (Kindle, Readwise), dedup scoring, the render engine and built-in styles, embedded-metadata reading |
| `./CitationSyntax` | `effect`, `@thomasfosterau/effect-parse` | The Pandoc and LaTeX citation readers alone, also exported from `.` as `CitationSyntax` |
| `./record` | `effect` only | The record model alone: `BiblioRecord` and its CSL schemas, provenance, the identifier brands and decoders, `toCslJson` / `fromCslJson` and the name, date and sanitising helpers (the root's own bindings) |
| `./sources` | `effect/http` | The `BiblioLookup` service and its layers, per-source lookup functions and response schemas, the typed error channel |
| `./xml` | `effect/encoding/Xml` (experimental) | The EndNote XML and MODS parsers and `detectXmlFormat` |
| `./yaml` | `effect/encoding/Yaml` (experimental) | The CITATION.cff 1.2.0 and Hayagriva readers and writers, `parseBibliographicYaml` and `detectYamlFormat` |

## Links

- Guides: [records and identifiers](https://github.com/thomasfosterau/effect-bib/blob/trunk/docs/records.md), [parsing and writing](https://github.com/thomasfosterau/effect-bib/blob/trunk/docs/parsing.md), [rendering and citations](https://github.com/thomasfosterau/effect-bib/blob/trunk/docs/rendering.md), [dedup](https://github.com/thomasfosterau/effect-bib/blob/trunk/docs/dedup.md), [lookup](https://github.com/thomasfosterau/effect-bib/blob/trunk/docs/lookup.md), [compatibility and scope](https://github.com/thomasfosterau/effect-bib/blob/trunk/docs/compatibility.md)
- API reference: the per-export doc comments (hover in your editor, or [the source](https://github.com/thomasfosterau/effect-bib/blob/trunk/packages/effect-bib/src))
- [Changelog](https://github.com/thomasfosterau/effect-bib/blob/trunk/packages/effect-bib/CHANGELOG.md), [security policy](https://github.com/thomasfosterau/effect-bib/blob/trunk/docs/SECURITY.md), [contributing](https://github.com/thomasfosterau/effect-bib/blob/trunk/docs/CONTRIBUTING.md), [MIT licence](https://github.com/thomasfosterau/effect-bib/blob/trunk/LICENSE)
