# Compatibility and scope

Wire compatibility, the entry-point split, the `Option` contract and what the package leaves to the application.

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

The root (`.`) exports every module with a namespace above, and is safe in a browser. `./record`, `./sources`, `./xml` and `./yaml` are the old names of `./Record` with `./Identifiers`, `./Sources`, `./Xml` and `./Yaml`; they are deprecated and go in the next minor version.

The split is a packaging commitment, not a convention: the root entry resolves none of the `effect` platform modules (`effect/http`, `effect/sql`, `effect/graphql`, …; see [the forbidden-module list](https://github.com/thomasfosterau/effect-bib/blob/trunk/packages/effect-bib/tests/fixtures/forbidden-effect-modules.mjs)) and none of `Sources`, `Xml` and `Yaml`, so a browser bundle that imports it never loads the HTTP clients or the experimental XML / YAML decoders; `./Record` and `./Identifiers` resolve no module outside `effect`, effect-parse included; `./Xml` adds `effect/encoding/Xml` alone and `./Yaml` adds `effect/encoding/Yaml` alone. Those modules are experimental, so CI pins the `effect` minor they are tested with and the peer floor is `^4.0.6`, which includes both decoders. [`tests/entry-points.test.ts`](https://github.com/thomasfosterau/effect-bib/blob/trunk/packages/effect-bib/tests/entry-points.test.ts) walks the real import graph of the sources and of the built artifact, and loads each built entry with the modules it must not reach made unresolvable.

## CITATION.cff mapping

The `./Yaml` entry reads and writes CFF 1.2.0 without changing the `BiblioRecord` wire shape.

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

## Hayagriva mapping

The `./Yaml` entry reads and writes [Hayagriva](https://github.com/typst/hayagriva/blob/main/docs/file-format.md), the YAML bibliography format of Typst. Types follow Hayagriva's own CSL mapping, except that `legislation` is always `legislation` (never `bill`), `misc` is always `document`, a talk (an `article` whose parent is a `conference`) is a `speech`, and types Hayagriva maps to nothing take a near one.

| Hayagriva type | CSL type read |
| --- | --- |
| `article` | By its parent: `periodical` `article-journal`, `newspaper` `article-newspaper`, `proceedings` `paper-conference`, `blog` `post-weblog`, `report` `report`, `thesis` `thesis`, `reference` `entry-encyclopedia`, `book` / `anthology` `chapter`, `thread` `post`, `web` `webpage`, `conference` `speech`; otherwise `article` |
| `chapter`, `anthos` | `chapter` (`chapter` in a `reference` is `entry-encyclopedia`) |
| `entry` | `entry-encyclopedia` in a `reference`, otherwise `entry` |
| `book`, `reference`, `proceedings` | `book` (`book` in a `periodical` is `periodical`) |
| `anthology` | `collection` |
| `periodical`, `newspaper` | `periodical` |
| `web`, `blog`, `thread` | `webpage` (`web` in a `blog` is `post-weblog`, in a `thread` `post`) |
| `video`, `scene` | `motion_picture`; a `video` in a `video` or `audio` is `broadcast`, a `scene` in a `performance` is `performance` |
| `audio` | `song`; in an `audio` or `video` `broadcast`, in a `book` `musical_score` |
| `artwork` | `graphic`; in an `article` `figure` |
| `conference`, `exhibition` | `event` |
| `repository` | `software` |
| `case`, `letter`, `misc`, `original` | `legal_case`, `personal_communication`, `document`, `document` |
| `legislation`, `manuscript`, `patent`, `performance`, `post`, `report`, `thesis` | The same |

| Hayagriva | Bibliographic record |
| --- | --- |
| Entry key | `id` and `citation-key` |
| `parent` | The first that is none of the below fills `container-title`, `container-title-short`, `container-author`. Its own parent, or the parent of a whole work such as a `book`, fills `collection-title`, `collection-number` (its `volume`) and `collection-editor`. A `conference` or `exhibition` fills `event-title`, `event-place`, `event-date`; a `repository` `source`; an `original` the `original-*` variables. |
| `volume` | `volume`, the container's before the entry's |
| `issue`, `edition`, `volume-total`, `language`, `genre`, `archive`, `publisher`, `editor`, `date`, `affiliated`, `isbn`, `issn`, `url` | Their variables, the entry's before the container's |
| `serial-number` | `doi`, `pmid`, `pmcid`, `arxiv`, `isbn` and `issn` fill `identifiers` when they are valid, `version` fills `version`, and `serial` or a bare value fills `number` |
| `location` | `event-place` of an event or performance, otherwise `publisher-place` when the publisher has none |
| `organization` | `publisher` of a thesis or report that has none, otherwise `authority` |
| `chapter`, `page-range`, `page-total`, `runtime`, `archive-location` | `chapter-number`, `page`, `number-of-pages`, `dimensions`, `archive-place` |

These go to `extra`: identifiers that are not valid and other schemes (`hayagriva.serial-number`), roles CSL has no variable for (`hayagriva.affiliated`), `time-range` (`hayagriva.time-range`), and the parents and grandparents the table above does not use (`hayagriva.parents`, at most 16 of each level). A person's `alias`, unknown fields, and the fields of a used parent that have no variable (a conference's `organization`, a container's `doi`) are dropped.

`toHayagriva` writes the inverse. These types have no equivalent and read back as a near one: `article-magazine`, `review` and `review-book` (`article-journal`), `bill`, `regulation` and `treaty` (`legislation`), `classic` and `pamphlet` (`book`), `dataset` (`software`), `entry-dictionary` (`entry-encyclopedia`), `map` (`graphic`), `standard` (`report`), and `hearing`, `interview` and `personal_communication` (`document`; Hayagriva documents a `letter` type, but its releases up to 0.10.1 reject a file that uses it). ORCIDs, `extra`, seasons, the end of a date range, `literal` dates and the variables not named above are not written, and a dropping particle is written as a prefix, which reads back as non-dropping.

## Compatibility

- **Wire compatibility.** `BiblioRecord` decodes every record the website application has persisted; any change to its shape (a field name, a key's optionality, an identifier brand, the `provenance` / `extra` shape) is a major version. The item `id`, `categories`, the rest of the CSL 1.0.2 variables and the `pmid` / `pmcid` / `arxiv` identifier slots are all optional, so a record from before they were typed still decodes; `fromCslJson(toCslJson(record))` moves such a record's CSL variables out of `extra`.
- **`Option`, not nullables.** Every value that can be absent is an `Option`: `isbnForms(isbn).isbn10`, `parsePersonName`, `makeCslName`, `cslNameDisplay`, `yearOf`, `bestConfidentMatch`, `getStyle`, an outcome's `position` and a rendered entry's `id` included. Options objects take plain optional members (`{ mode: "lenient" }`; omit a key rather than pass `undefined`), and the `BiblioRecord` wire shape keeps its native optional keys.
- **Scope.** The package stops at the CSL record: mapping records onto an application's own data model and persisting them stay in the application.
