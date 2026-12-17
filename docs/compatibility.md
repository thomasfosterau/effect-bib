# Compatibility and scope

Wire compatibility, the entry-point split, the `Option` contract and what the package leaves to the application.

## Entry points

| Subpath | Imports | Contents |
| --- | --- | --- |
| `.` | `effect`, `@thomasfosterau/effect-parse` | `BiblioRecord` and the CSL-JSON interop, the identifier brands and decoders, the file parsers and writers, dedup scoring, the render engine and the built-in styles |
| `./record` | `effect` only | The record model alone: `BiblioRecord` and its CSL schemas, provenance, the identifier brands and decoders, `toCslJson` / `fromCslJson` and the name, date and sanitising helpers (the root's own bindings) |
| `./sources` | `effect/http` | The `BiblioLookup` service and its layers, the per-source lookup functions and response schemas, the typed error channel |
| `./xml` | `effect/encoding/Xml` | The EndNote XML and MODS parsers and `detectXmlFormat` |

The split is a packaging commitment, not a convention: the root entry resolves none of the `effect` platform modules (`effect/http`, `effect/sql`, `effect/graphql`, …; see [the forbidden-module list](https://github.com/thomasfosterau/effect-bib/blob/trunk/packages/effect-bib/tests/fixtures/forbidden-effect-modules.mjs)) and no `sources/` or `xml/` module, so a browser bundle that imports it never loads the HTTP clients or the experimental XML decoder; `./record` resolves no module outside `effect`, effect-parse included; `./xml` adds `effect/encoding/Xml` alone. That module is experimental, so CI pins the `effect` minor it is tested with and the peer floor is `^4.0.6`, the release that added it. [`tests/entry-points.test.ts`](https://github.com/thomasfosterau/effect-bib/blob/trunk/packages/effect-bib/tests/entry-points.test.ts) walks the real import graph of the sources and of the built artifact, and loads each built entry with the modules it must not reach made unresolvable.

## Compatibility

- **Wire compatibility.** `BiblioRecord` decodes every record the website application has persisted; any change to its shape (a field name, a key's optionality, an identifier brand, the `provenance` / `extra` shape) is a major version. The item `id`, `categories`, the rest of the CSL 1.0.2 variables and the `pmid` / `pmcid` / `arxiv` identifier slots are all optional, so a record from before they were typed still decodes; `fromCslJson(toCslJson(record))` moves such a record's CSL variables out of `extra`.
- **`Option`, not nullables.** Every value that can be absent is an `Option`: `isbnForms(isbn).isbn10`, `parsePersonName`, `makeCslName`, `cslNameDisplay`, `yearOf`, `bestConfidentMatch` and `getStyle` included. Options objects take plain optional members (`{ mode: "lenient" }`; omit a key rather than pass `undefined`), and the `BiblioRecord` wire shape keeps its native optional keys.
- **Scope.** The package stops at the CSL record: mapping records onto an application's own data model and persisting them stay in the application.
