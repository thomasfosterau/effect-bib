---
"@thomasfosterau/effect-bib": minor
---

**Breaking:** the root entry exports one namespace per module, as `effect` does, and each module has a subpath of the same name. No export was renamed. Either import from the module's subpath, or use its namespace from the root:

```ts
// Before
import { fromCslJson, renderReference } from "@thomasfosterau/effect-bib";
// After
import { fromCslJson } from "@thomasfosterau/effect-bib/Record";
import { renderReference } from "@thomasfosterau/effect-bib/Render";
// or
import { Record, Render } from "@thomasfosterau/effect-bib";
```

| Module | Holds |
| --- | --- |
| `Record` | `BiblioRecord`, the `Csl*` schemas, `Provenance`, `fromCslJson`, `toCslJson`, the name, date and `sanitise*` helpers, `RecordLimits`, `MAX_AUTHORS`, `MAX_TEXT_FIELD_LENGTH` |
| `Identifiers` | `Isbn`, `Doi`, `Issn`, `Orcid`, `Pmid`, `Pmcid`, `Arxiv`, their `decode*` functions, `isbnForms`, `convertIsbn*`, `normaliseDoi` |
| `Parse` | `parseBibliographicFile`, `detectFormat`, the per-format `parse*` readers, `ParseOutcome`, `ParseOptions`, `ImportFormat`, `SkipReason`, `MAX_INPUT_LENGTH`, `MAX_RECORDS` |
| `Streaming` | `parseBibliographic`, `parseBibliographicStream`, `InputTooLarge` |
| `Write` | `toBibtex`, `toRis`, `toCslYaml`, `citationKeys`, `CitationKeyPattern`, `LatexDialect` |
| `Render` | `render*`, the styles, `enLocale`, `RichText` and its constructors, `toHtml`, `toMarkdown`, `toPlainText`, the CSL markup functions |
| `Dedup` | `scoreMatch`, `bestConfidentMatch`, `isConfidentMatch`, `matchConfidence`, `recordMatchInput`, `MatchInput` |
| `Embedded` | `readEmbeddedMetadata` |
| `Highlights` | `parseKindleClippings`, `parseReadwiseCsv`, `highlightMatchInput`, `HighlightOutcome` |
| `CitationSyntax` | unchanged |

`./sources`, `./xml` and `./yaml` are now `./Sources`, `./Xml` and `./Yaml`, and `./record` is `./Record` and `./Identifiers`. The old four still work but are deprecated, and go in the next minor version.
