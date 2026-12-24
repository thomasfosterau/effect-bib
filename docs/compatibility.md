# Compatibility and scope

Wire compatibility, the entry-point split, the `Option` contract and what the package leaves to the application.

## Entry points

| Subpath | Imports | Contents |
| --- | --- | --- |
| `.` | `effect`, `@thomasfosterau/effect-parse` | `BiblioRecord` and the CSL-JSON interop, the identifier brands and decoders, the file parsers and writers, dedup scoring, the render engine and the built-in styles |
| `./CitationSyntax` | `effect`, `@thomasfosterau/effect-parse` | The Pandoc and LaTeX citation readers alone, also exported from `.` as `CitationSyntax` |
| `./record` | `effect` only | The record model alone: `BiblioRecord` and its CSL schemas, provenance, the identifier brands and decoders, `toCslJson` / `fromCslJson` and the name, date and sanitising helpers (the root's own bindings) |
| `./sources` | `effect/http` | The `BiblioLookup` service and its layers, the per-source lookup functions and response schemas, the typed error channel |
| `./xml` | `effect/encoding/Xml` | The EndNote XML and MODS parsers and `detectXmlFormat` |
| `./yaml` | `effect/encoding/Yaml` | The CITATION.cff 1.2.0 reader and writer, `parseBibliographicYaml` and `detectYamlFormat` |

The split is a packaging commitment, not a convention: the root entry resolves none of the `effect` platform modules (`effect/http`, `effect/sql`, `effect/graphql`, …; see [the forbidden-module list](https://github.com/thomasfosterau/effect-bib/blob/trunk/packages/effect-bib/tests/fixtures/forbidden-effect-modules.mjs)) and no `sources/`, `xml/` or `yaml/` module, so a browser bundle that imports it never loads the HTTP clients or the experimental XML / YAML decoders; `./record` resolves no module outside `effect`, effect-parse included; `./xml` adds `effect/encoding/Xml` alone and `./yaml` adds `effect/encoding/Yaml` alone. Those modules are experimental, so CI pins the `effect` minor they are tested with and the peer floor is `^4.0.6`, which includes both decoders. [`tests/entry-points.test.ts`](https://github.com/thomasfosterau/effect-bib/blob/trunk/packages/effect-bib/tests/entry-points.test.ts) walks the real import graph of the sources and of the built artifact, and loads each built entry with the modules it must not reach made unresolvable.

## CITATION.cff mapping

The `./yaml` entry reads and writes CFF 1.2.0 without changing the `BiblioRecord` wire shape.

| CFF | Bibliographic record |
| --- | --- |
| Root `type` | `software` / `dataset`; the root defaults to `software`. Reference types also map common articles, books, chapters, conference papers, reports, theses and web pages to their CSL types, with unknown reference types falling back to `document`. |
| `title`, `version`, `abstract` | The same CSL variables, as plain text. |
| `authors`, `editors` | CSL person names (`family-names` → `family`, `given-names` → `given`, `name-particle` → `non-dropping-particle`, `name-suffix` → `suffix`, ORCID validated) and entity `name` → `literal`. |
| `date-released`, `date-published`, `year` | `issued`; an ISO year / month / day becomes `date-parts`. |
| `doi`, `identifiers` | The first valid DOI in top-level / list order becomes `identifiers.doi`; the first URL identifier becomes `URL` when top-level `url` is absent. |
| `url`, `repository-code` | `url`, then identifier URL, then `repository-code` supplies `URL`. The repository URL is also kept as `extra["cff.repository-code"]`. |
| `license` | The native CSL `license` slot; a list joins with `OR`. |
| `keywords` | `keyword`, joining list items with `, `; the writer splits comma / semicolon-separated keywords, so separators canonicalise. |
| `message` | `extra["cff.message"]`; `toCff`'s `message` option takes precedence when writing. |
| `preferred-citation`, `references` | Further outcomes after the root, in that order. Only a parsed preferred citation carries `preferred: true`. |

The reader drops contacts, commits, identifier descriptions, scope text and other unmodelled CFF keys rather than validating the full CFF JSON Schema. The writer emits only the mappings above, not preferred citations or references. It returns an empty string when the record has no usable title or author, because CFF requires both. CSL markup, partial / literal / raw dates (the writer emits only complete ISO `YYYY-MM-DD` date parts), provenance and unrelated `extra` keys are not written. Common reference fields `journal`, `volume`, `issue`, `pages`, `publisher`, `isbn` and `issn` map to their CSL equivalents.

## Compatibility

- **Wire compatibility.** `BiblioRecord` decodes every record the website application has persisted; any change to its shape (a field name, a key's optionality, an identifier brand, the `provenance` / `extra` shape) is a major version. The item `id`, `categories`, the rest of the CSL 1.0.2 variables and the `pmid` / `pmcid` / `arxiv` identifier slots are all optional, so a record from before they were typed still decodes; `fromCslJson(toCslJson(record))` moves such a record's CSL variables out of `extra`.
- **`Option`, not nullables.** Every value that can be absent is an `Option`: `isbnForms(isbn).isbn10`, `parsePersonName`, `makeCslName`, `cslNameDisplay`, `yearOf`, `bestConfidentMatch` and `getStyle` included. Options objects take plain optional members (`{ mode: "lenient" }`; omit a key rather than pass `undefined`), and the `BiblioRecord` wire shape keeps its native optional keys.
- **Scope.** The package stops at the CSL record: mapping records onto an application's own data model and persisting them stay in the application.
