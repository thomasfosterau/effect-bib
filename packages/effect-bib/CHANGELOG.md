# @thomasfosterau/effect-bib

## 0.10.0

### Minor Changes

- [#318](https://github.com/thomasfosterau/effect-bib/pull/318) [`a9bcc5e`](https://github.com/thomasfosterau/effect-bib/commit/a9bcc5e098641fc0be64717234e3c3cfe5367812) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Support effect-parse 0.8 to 0.11, and move the `./rdf` entry to effect-rdf `^0.8.0` and effect-xml `^0.9.0`.

  **Breaking for `./rdf`:** its optional peers effect-rdf `^0.7.0` and effect-xml `^0.6.0` are no longer accepted, so upgrade both together. effect-rdf 0.8.0 needs effect-parse 0.7 or later. The other entries keep their effect-parse floor of `^0.4.1`.

## 0.9.0

### Minor Changes

- [#316](https://github.com/thomasfosterau/effect-bib/pull/316) [`5df3f7b`](https://github.com/thomasfosterau/effect-bib/commit/5df3f7bd4bfd8c13333df54fda6923c0ae9e1016) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Rewrite the `./Csl` style processor, so that styles from the CSL repository render as they should.

  - It covers CSL 1.0.2: names and et-al rules, dates and ranges, numbers and ordinals, text case, quotation marks, page ranges, sorting, disambiguation, year suffixes, cite collapsing, note positions and subsequent-author substitution. It passes 775 of the 845 tests of the official CSL test suite.
  - `renderCitations` and `renderBibliography` hand a whole document to a style that has its own `process`, as every CSL style now does. A cluster takes a `note` number, for note styles.
  - A dependent style fails with a `CslXmlError` whose `parent` names the style to load.
  - `fromCslJson` reads date parts written as text (`[["2004", "5"]]`), and `parseCslMarkup` reads `<sc>` as small caps.

  **Breaking, `./Csl` only:** the types of the parsed style and locale (`CslStyleAst`, `CslLocale` and their parts) have changed. So have the reasons of `CslXmlError` and the options of `CslLocale.term`. `styleAstOf` and `styleFromRoot` are gone (read `ast` of the style `CslStyle.fromXml` gives). `CslStyle.fromXml(xml).citationStyle` is used as before.

## 0.8.0

### Minor Changes

- [#310](https://github.com/thomasfosterau/effect-bib/pull/310) [`8be186e`](https://github.com/thomasfosterau/effect-bib/commit/8be186e2369612839424900dd4f0832d683f8fdf) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - feat: a CSL 1.0.2 style processor and CSL locales behind a new `./Csl` entry point. `CslStyle.fromXml(text)` parses a style document (decoded with `effect/encoding/Xml` and Effect `Schema`) into a typed AST (`info`, `macro`, `citation` / `bibliography` layouts, `text`, `names` with `name` / `et-al` / `substitute`, `date` with `date-part`, `number`, `label`, `group`, `choose` / `if`, sort keys, `independent-parent`) and wires it to the existing `CitationStyle` contract: name formatting (initialisation, particles, `et-al-min` / `use-first`, `and`), date and number formatting, `text-case` respecting `nocase`, `strip-periods`, punctuation-in-quote, affixes / delimiters, group suppression, and bibliography sort keys. `CslLocale.fromXml(text)` loads CSL locale XML (terms in long / short forms, date formats, punctuation-in-quote, month names, ordinals) with the `de-AT` → `de-DE` → `en-US` fallback chain via `CslLocale.resolve`. Like `./Xml`, the new entry is a subpath of its own, so the browser-safe root entry is unchanged. Part of [#85](https://github.com/thomasfosterau/effect-bib/issues/85); disambiguation and the long tail of the specification follow in Phase 2.

- [#311](https://github.com/thomasfosterau/effect-bib/pull/311) [`76569b5`](https://github.com/thomasfosterau/effect-bib/commit/76569b57260bfafbb756c3e62dca5cdc87852d05) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - feat: add a `./rdf` entry (on `@thomasfosterau/effect-rdf` `^0.7.0` and `@thomasfosterau/effect-xml` `^0.6.0`, both optional peers, so the root entry stays light) implementing the RDF half of [#110](https://github.com/thomasfosterau/effect-bib/issues/110):

  - **Zotero RDF** (`bib:`/`z:`/`dc:`/`foaf:`/`prism:` over RDF/XML): `Zotero.parseZoteroRdf` imports a Zotero RDF export into per-item `ParseOutcome`s, `Zotero.toZoteroRdf` exports records back.
  - **`BiblioRecord` ↔ RDF `Dataset` mappings** over BIBO, FaBiO, Dublin Core terms, PRISM and schema.org: `Dataset.recordToDataset` / `recordFromDataset` / `recordsFromDataset`, published as JSON-LD (`toJsonLd` / `fromJsonLd`) or Turtle (`toTurtle` / `fromTurtle`), with SHACL validation via `Shacl.validateDataset` / `conformsToShacl` against a built-in shapes graph.
  - **DOI content negotiation** for `text/turtle` (`Doi.lookupDoiTurtle`) and `application/ld+json` (`Doi.lookupDoiJsonLd`) alongside `byDoiCsl`, under the same agency allow-list, timeout and body cap.
  - **RDFa / Microdata** embedded page metadata (`Embedded.parseEmbeddedRdf` / `embeddedRdfRecords` / `extractEmbeddedRdf`), read through effect-rdf's built-in `./rdfa` and `./structured` (a separate `effect-rdfa` package is not published; RDFa ships inside `@thomasfosterau/effect-rdf` 0.7.x).

  All readers are total (malformed input is a `skipped` outcome, never a throw) and share the existing input / record caps. Records read from RDF are stamped with the closest existing `ProvenanceSource` literal (`csl-json` for Zotero RDF and DOI negotiation, `html` for page metadata); a dedicated literal would be a `BiblioRecord` wire-shape change and needs a major.

### Patch Changes

- [#315](https://github.com/thomasfosterau/effect-bib/pull/315) [`f04c7e1`](https://github.com/thomasfosterau/effect-bib/commit/f04c7e1635e2d3cf893a66e52e9c79dfca65c4e7) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Spell out the one-letter parameter names in the declarations and doc comments, so an editor shows what each argument is. Behaviour is unchanged.

## 0.7.1

### Patch Changes

- [#307](https://github.com/thomasfosterau/effect-bib/pull/307) [`3e664ec`](https://github.com/thomasfosterau/effect-bib/commit/3e664ec2e7b2cca9c0a20af7c9f3cd0dcf859e01) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - fix: `parseCff` and `parseHayagriva` refuse a YAML scalar with a run of more than 256 digits before decoding it, so a long digit run in a `CITATION.cff` no longer sends `effect/encoding/Yaml`'s number-shaped scalar check into quadratic time. Such an input is one `malformed` outcome; shorter digit runs parse as before.

## 0.7.0

### Minor Changes

- [#305](https://github.com/thomasfosterau/effect-bib/pull/305) [`0a69493`](https://github.com/thomasfosterau/effect-bib/commit/0a69493bd5ca76ee82d5d9a0e6d5cb7e759ccd92) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - **Breaking:** three optional fields are now always present, as an `Option`:

  | Field | Was | Now |
  | --- | --- | --- |
  | `ParseOutcome.position` | `SourcePosition`, or absent | `Option<SourcePosition>` |
  | `HighlightOutcome.position`, when `skipped` | `SourcePosition`, or absent | `Option<SourcePosition>` |
  | `RenderedEntry.id` | `string`, or absent | `Option<string>` |

  ```ts
  // Before
  const line = outcome.position?.line;
  // After
  const line = Option.map(outcome.position, (position) => position.line);
  ```

  A parsed highlight's `position` is still a plain `SourcePosition`, since it always has one. An outcome or entry you build yourself, such as in a test, needs the field: `position: Option.none()`.

- [#304](https://github.com/thomasfosterau/effect-bib/pull/304) [`2346c53`](https://github.com/thomasfosterau/effect-bib/commit/2346c5327f3c5dcfc55e341e20a935fc2dbfc0cc) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - **Breaking:** the root entry exports one namespace per module, as `effect` does, and each module has a subpath of the same name. No export was renamed. Either import from the module's subpath, or use its namespace from the root:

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

## 0.6.0

### Minor Changes

- [#301](https://github.com/thomasfosterau/effect-bib/pull/301) [`a76a875`](https://github.com/thomasfosterau/effect-bib/commit/a76a87587b000e5dc50aa2e710f00ce50d524db2) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Look many DOIs up at once, use an OpenAlex API key, and keep to Crossref's and OpenAlex's published limits.

  - **`BiblioLookup.byDois(dois)`** asks OpenAlex for 100 DOIs in each request and returns a `HashMap` of the records found. An implementation of `BiblioLookup` of your own, such as a test stub, needs the new method.
  - **`credentials: { openAlexApiKey }`** on `biblioLookupLayer` and `biblioLookupClientLayer` takes a `Redacted` key and sends it to OpenAlex alone.
  - **Crossref and OpenAlex are now limited by default**, to the rates they publish for callers with or without an email address or a key, and Crossref's rate limit headers can slow a rate down. Name a source in `limits` to replace its default; `{}` lifts it.
  - **Concurrent `byDoiRecord` lookups share requests** to Crossref, and give the same records as before.

- [#303](https://github.com/thomasfosterau/effect-bib/pull/303) [`4cb34f5`](https://github.com/thomasfosterau/effect-bib/commit/4cb34f591397c4e4af2d2e204ecb54e3895897db) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `BiblioLookup.byTitleStream(query)` streams every candidate a title search finds, asking OpenAlex for a page of 100 only when the stream reaches it. Past the first page it needs `credentials.openAlexApiKey`. `streamOpenAlexByTitle` is the same search over a client of your own. An implementation of `BiblioLookup` of your own needs the new method.

- [#302](https://github.com/thomasfosterau/effect-bib/pull/302) [`050df7e`](https://github.com/thomasfosterau/effect-bib/commit/050df7e91af6d806e7e5e4609e6b73ed4f324370) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Look up by PMID, arXiv id, or whatever identifier you have.

  - **`BiblioLookup.byPmid`** reads an article from PubMed, up to 200 lookups to a request, with the fields `parseMedline` gives.
  - **`BiblioLookup.byArxiv`** resolves an arXiv id through the DOI arXiv registers for it.
  - **`BiblioLookup.byIdentifier`** takes a DOI, arXiv id, PMID, PMCID, ISBN or web address and looks it up in the right place. An implementation of `BiblioLookup` of your own needs these three methods.
  - **`credentials.ncbiApiKey`** raises PubMed's default limit from 3 requests a second to 10.
  - `LookupSource` gains `"pubmed"`, and `InvalidIdentifier.kind` gains `"arxiv"`, `"pmid"` and `"unknown"`.

- [#299](https://github.com/thomasfosterau/effect-bib/pull/299) [`d7d6c4b`](https://github.com/thomasfosterau/effect-bib/commit/d7d6c4b930f89ff05c166a9ae929b3ba9f0ae063) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The `./yaml` entry point now reads and writes Hayagriva, the YAML bibliography format of Typst.

  - **`parseHayagriva(content, options?)`** reads each entry into a record. Its parents become the container, series, event and original-publication variables, and decide its type.
  - **`toHayagriva(records)`** writes a file Typst's `#bibliography` reads, leaving out any value that would make Typst reject the file.
  - **`detectYamlFormat`** and **`parseBibliographicYaml`** know the new `"hayagriva"` format, and records carry the new `provenance.source` value `"hayagriva"`.

## 0.5.0

### Minor Changes

- [#297](https://github.com/thomasfosterau/effect-bib/pull/297) [`0ba2a9d`](https://github.com/thomasfosterau/effect-bib/commit/0ba2a9df90d86c8f220a9c70b09e5cad3fe6a1e9) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Lookups can now be rate limited and retried, and `LookupFailed` says what kind of failure it was.

  - **`limits`** on `biblioLookupLayer` / `biblioLookupClientLayer` caps the requests in flight and the requests started per interval for each source. Off unless set.
  - **`retry`** repeats transient failures with exponential backoff and honours `Retry-After`. Off unless set; `retry: {}` uses the defaults.
  - **`LookupFailed.reason`** is one of `Transport`, `Status` (with `status` and `retryAfter`), `UnexpectedBody`, `Timeout`, `TooLarge` or `Redirect`, for `Effect.catchReason`. `description` is unchanged.
  - **Tracing.** Lookup requests no longer produce Effect's own HTTP client spans or send trace headers, because those spans recorded the request URL, contact email included. Each request is a `BiblioLookup.request` span naming only its source.

  **Migration.** `reason` is required, so code that builds a `LookupFailed` itself, such as a test stub, must add it: `new LookupFailed({ source, reason: new TransportReason(), description })`. Code that only reads or catches the error needs no change.

- [#298](https://github.com/thomasfosterau/effect-bib/pull/298) [`a7f0c0a`](https://github.com/thomasfosterau/effect-bib/commit/a7f0c0acedc61f7adb17dad767505c1bbc20cd1b) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - New `CitationSyntax` module reads citations as writers type them into the clusters `renderCitations` takes, each with the span of source it came from.

  - **`CitationSyntax.pandoc(text)`** reads Pandoc Markdown: `[see @doe99, pp. 33-35; -@smith04]`, `@doe99 [p. 33]`, `@{https://example.com}`.
  - **`CitationSyntax.latex(text)`** reads `\cite`, `\parencite`, `\autocite`, `\footcite`, `\textcite`, `\citep` and `\citet`, with notes and several keys.
  - **Locators.** `pp. 33-35`, `chapter 3` or a bare number becomes `label` and `locator`; the rest is the `suffix`.

  It is also importable from `@thomasfosterau/effect-bib/CitationSyntax`.

### Patch Changes

- [#294](https://github.com/thomasfosterau/effect-bib/pull/294) [`2e7178e`](https://github.com/thomasfosterau/effect-bib/commit/2e7178e097beebd76780b1b0f45c59b0ecb1aadb) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `parseBibliographicStream` now gives the same outcomes as `parseBibliographicFile` for malformed files, and long runs of white space or letters no longer take quadratic time.

  - **Line endings.** A lone CR ends a line in RIS, MEDLINE and Refer files, as it already did in CSV, whether the file is read whole or streamed. An RIS value holding a U+2028 or U+2029 separator is kept instead of dropped.
  - **Byte order mark.** An RIS file that starts with one keeps its first record, and a MEDLINE or Refer file its first tag.
  - **BibTeX.** An entry type must be a name BibTeX accepts, so an `@` in a comment, such as an email address, no longer swallows the entry after it. The stream now reads entries inside `@comment`, entries with an escaped brace, and every definition of an `@string` that holds several. It applies only the macros defined before an entry, and it waits for a parent's own parent.
  - **CSV.** The stream finds the header after leading blank lines and keeps a row of white space, as the whole-file parse does.
  - **Speed.** The CSV and Readwise author split, the MEDLINE short-name and article-id patterns, and the Kindle title, author and date patterns are linear in the length of the input.

## 0.4.0

### Minor Changes

- [#285](https://github.com/thomasfosterau/effect-bib/pull/285) [`d7b46e1`](https://github.com/thomasfosterau/effect-bib/commit/d7b46e1558042ea41b1189be46b9ebc60456f9f1) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add a Citation File Format 1.2.0 reader and writer behind the new `./yaml` entry point, using full `effect/encoding/Yaml` parsing while keeping the root entry browser-safe. Map software and dataset metadata, people and entities, identifiers, dates, licenses, keywords, repository URLs, preferred citations and references to the existing bibliographic record model, with bounded total parsing and round-trip tests.

  Add compiled JabRef-style citation-key patterns with typed parse errors, author/title/field markers, left-to-right modifiers, regeneration options and BibTeX-writer integration. Preserve the existing `authorYEARword` default, own-key behavior, stop words, unsafe-character cleaning and collision suffixes when no pattern is supplied.

- [#283](https://github.com/thomasfosterau/effect-bib/pull/283) [`3b4bf12`](https://github.com/thomasfosterau/effect-bib/commit/3b4bf123916c7b2a6366c628843fb35b551fea24) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add runtime `Schema.Literals` schemas for the closed parser, highlight, citation, rendering, LaTeX and XML unions without changing their existing types or public function signatures. Widen the optional `@thomasfosterau/effect-parse` peer range to `^0.4.1 || ^0.5.0 || ^0.6.0 || ^0.7.0`, verified against 0.7.0. Internal `Option`, guard, struct and collection cleanups preserve record wire compatibility, entry-point boundaries and deterministic output.

## 0.3.1

### Patch Changes

- [#280](https://github.com/thomasfosterau/effect-bib/pull/280) [`8b2bc38`](https://github.com/thomasfosterau/effect-bib/commit/8b2bc3878ba72474fb9e0ec38d9a4c8d723ff4c6) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Harden guarded fetches against trailing-dot SSRF bypasses and unsafe redirect handling. Only standard redirect statuses are followed, intermediate response bodies are cancelled, cross-origin credentials are stripped, HTTPS-to-HTTP downgrades are refused, and redirects that rewrite a request to GET also discard its body and entity headers.

- [#282](https://github.com/thomasfosterau/effect-bib/pull/282) [`8dbf6e4`](https://github.com/thomasfosterau/effect-bib/commit/8dbf6e4a079fc1071af5ac81933c263b5e7aea70) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Preserve escaped delimiters, literal text, and open date ranges across BibTeX writer/reader round trips, including braces, backticks, adjacent dash ligatures, command-leading literal names, and verbatim percent escapes. Make RIS type mappings reversible and read the full dates and tagged fields that the RIS writer emits.

- [#275](https://github.com/thomasfosterau/effect-bib/pull/275) [`c6dda77`](https://github.com/thomasfosterau/effect-bib/commit/c6dda770fc3bed1ec356889fce0c5eea06d1602e) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Bound fixed-host JSON lookups to ten seconds and `MAX_INPUT_LENGTH` bytes, and preserve required services in `withFetchTimeout`'s type. Lookup errors no longer disclose request URLs, contact parameters, credentials or unnecessary upstream response details. `RefusedUrl` now omits URL credentials, query and fragment, and uses `<unparseable URL>` when the input cannot be parsed.

- [#274](https://github.com/thomasfosterau/effect-bib/pull/274) [`e75a13c`](https://github.com/thomasfosterau/effect-bib/commit/e75a13c99683c30bc362cdb3f19423dbcf3b8a4b) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Split the format readers out of the 1,500-line `src/parse.ts` into one module per format under `src/read/` (`bibtex`, `csl-json`, `csl-yaml`, `csv`, `ris`, `medline`, `refer`), mirroring `src/write/`. The shared outcome types, options, bounds, positions and record assembly live in `src/read/shared.ts`, and the tagged-line machinery the RIS, MEDLINE and Refer readers share on purpose in `src/read/tagged.ts`. `src/parse.ts` keeps the `parseBibliographicFile` dispatch and re-exports the readers, so the public API is unchanged: the emitted root `dist/index.d.ts` is byte-identical to the previous release and every export of `dist/parse.js` still resolves. A few previously private helpers are now exported from their `src/read/` module (marked `@category internal`) so the readers can share them.

## 0.3.0

### Minor Changes

- [#262](https://github.com/thomasfosterau/effect-bib/pull/262) [`a84f3f6`](https://github.com/thomasfosterau/effect-bib/commit/a84f3f60a647300d268e2755bd00603251396443) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Read reading highlights: `parseKindleClippings` reads a Kindle `My Clippings.txt` and `parseReadwiseCsv` a Readwise CSV export into `HighlightOutcome`s, each `Highlight` carrying its text, note, book, location or page and date, with Kindle notes attached to the highlight they annotate. `highlightMatchInput` gives a highlight's book as a `MatchInput`, to file it under a stored record.

- [#260](https://github.com/thomasfosterau/effect-bib/pull/260) [`3b158b5`](https://github.com/thomasfosterau/effect-bib/commit/3b158b55ca1a94659227234705733177efa4c29b) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add EndNote XML and MODS import in a new `./xml` entry point: `parseEndnoteXml`, `parseMods`, `parseBibliographicXml` and `detectXmlFormat`. Each returns an `Effect` of the root entry's `ParseOutcome`s that never fails; a document that is not well-formed, or that uses an entity reference (which is never expanded), keeps the records before the fault and ends with one `malformed` outcome. Records are stamped with the new `provenance.source` values `"endnote-xml"` and `"mods"`.

  The parsers read with `effect/encoding/Xml`, which is experimental, so the root entry stays free of it and the `effect` peer floor rises to `^4.0.6`, the release that added it.

### Patch Changes

- [#267](https://github.com/thomasfosterau/effect-bib/pull/267) [`14a5371`](https://github.com/thomasfosterau/effect-bib/commit/14a537100516ed0aba41dfb2101ee731022ab5bd) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Fix the BibTeX scanner reading `\@`-escaped commands inside a `@preamble` body as entries: `@preamble` blocks are now consumed whole (their bodies are LaTeX code, not BibTeX), while `@comment` bodies are still scanned for entries inside, as before. Previously `@preamble{"…\@ifundefined{url}…"}` produced spurious `url` and `bibcyr` entries.

- [#264](https://github.com/thomasfosterau/effect-bib/pull/264) [`b97c01b`](https://github.com/thomasfosterau/effect-bib/commit/b97c01bb55168d6e47b6695a7cd339c1df37f382) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Fix the RIS writer emitting BC (negative) years malformed: `risDate` padded a negative year with `padStart(4, "0")`, producing `0-44/03/15/` for 44 BC. Years now write astronomically numbered, as the BibTeX writer does (CSL `-44` → `-0043`), with the sign outside the four-digit padding, in both `PY` and `DA`. The RIS reader converts astronomical years back to CSL years, so `parseRis(toRis(records))` keeps era years.

## 0.2.2

### Patch Changes

- [#252](https://github.com/thomasfosterau/effect-bib/pull/252) [`9f81c5f`](https://github.com/thomasfosterau/effect-bib/commit/9f81c5f27eb767e8a93b34d91dfe1a1a5e59754b) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `toBibtex` writes BC (negative CSL) years as ISO 8601 / EDTF astronomical years with the sign outside the padding (`-1` → `0000`, `-44` → `-0043`, `-380` → `-0379`), so `parseBibtex` reads them back unchanged instead of a year earlier or as a literal.

## 0.2.1

### Patch Changes

- [#210](https://github.com/thomasfosterau/effect-bib/pull/210) [`f3bcf16`](https://github.com/thomasfosterau/effect-bib/commit/f3bcf16753641628052bacc7d9c0a07e9ae9c370) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Drop issue references from doc comments in the emitted declarations.

## 0.2.0

### Minor Changes

- [#197](https://github.com/thomasfosterau/effect-bib/pull/197) [`1242c49`](https://github.com/thomasfosterau/effect-bib/commit/1242c49d624e0072b7d907a165413d0dd73373a2) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `BiblioRecord.extra` and `toCslJson`'s `CslJsonItem` are now typed as JSON (`Record<string, Schema.Json>`) instead of `Record<string, unknown>`, so `fromCslJson(toCslJson(record))` type-checks with no decode step. Every stored `extra` came from JSON, so decoding is unchanged; code that wrote a non-JSON value (a function, a `Date`, `undefined`) into `extra` no longer compiles, and `fromCslJson` now drops such a member from a hostile input rather than carrying it.

- [#173](https://github.com/thomasfosterau/effect-bib/pull/173) [`594c6c1`](https://github.com/thomasfosterau/effect-bib/commit/594c6c1ffd4f1ec688336a04417aace7e4e97f15) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `CslJsonItem` is now also a schema (`Schema.Record(Schema.String, Schema.Unknown)`), and its type is that schema's `Type`: a readonly string-keyed object, so `toCslJson`'s result is readonly. Internally, Effect's helper modules are imported under their canonical aliases (`Arr`, `P`, `R`, `Str`), with no other change in behaviour.

- [#175](https://github.com/thomasfosterau/effect-bib/pull/175) [`ae18007`](https://github.com/thomasfosterau/effect-bib/commit/ae180079f7880003accc91b1d38ec440c6d093bb) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Every value that can be absent is now an `Option` (breaking). `makeCslName` and `parsePersonName` return `Option<CslName>`, `cslNameDisplay` returns `Option<string>`, `yearOf` returns `Option<number>` (and its date parameter is optional), `bestConfidentMatch` returns `Option<T>`, `getStyle` returns `Option<CitationStyle>`, and `IsbnForms.isbn10` is an `Option<string>`. They returned `null` / `undefined` before. Options objects and the `BiblioRecord` wire shape are unchanged.

- [#163](https://github.com/thomasfosterau/effect-bib/pull/163) [`76df56e`](https://github.com/thomasfosterau/effect-bib/commit/76df56e139aaf565245f0c3f9bfd9fe9520dc95f) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Add a `./record` entry point exporting the record model alone (`BiblioRecord` and its CSL schemas, provenance, the identifier brands and decoders, `toCslJson` / `fromCslJson` and the name, date and sanitising helpers), whose module graph reaches `effect` and nothing else. `@thomasfosterau/effect-parse` is now an optional peer dependency with the range `^0.4.1 || ^0.5.0` instead of an exact dependency: install it alongside to use the root entry's parsers; a consumer of `./record` alone needs no effect-parse. The BibTeX scanner imports effect-parse's `/Parser`, `/Token` and `/Compiler` subpaths instead of its root barrel.

- [#180](https://github.com/thomasfosterau/effect-bib/pull/180) [`255869e`](https://github.com/thomasfosterau/effect-bib/commit/255869ee9e928b1fdfcc5efa15c3aedc04ce3859) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Breaking: the total decoders and sanitisers take named types instead of `unknown`. `fromCslJson(item)`, `readCslName(entry)` and `readCslNameArray(value, maxNames?)` take `Schema.Json`; `sanitiseText(value, maxLength?)` takes a `string` and `sanitiseYear(value)` a `string | number`. Decode an untrusted value first (`Schema.decodeUnknownOption(Schema.Json)` or `Schema.String`), then pass it in; a non-string or non-year input is now a decode `None` at the caller's boundary rather than a `None` from the sanitiser.

### Patch Changes

- [#187](https://github.com/thomasfosterau/effect-bib/pull/187) [`0eaff63`](https://github.com/thomasfosterau/effect-bib/commit/0eaff63019bfa6a24629f23af0db38d3315a5680) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `parseBibliographicStream` now reads a CRLF line break that falls between two chunks as one break, so the later entries' `SourcePosition.line` matches the whole-file parse (it counted the `\r` and the `\n` as two breaks before). A chunk's trailing `\r` is held until the next chunk or the end of the stream.

- [#181](https://github.com/thomasfosterau/effect-bib/pull/181) [`e02bb1a`](https://github.com/thomasfosterau/effect-bib/commit/e02bb1ac187b5f0b96956a9494f1780f89234733) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Doc comments now carry the API detail the package README used to hold (BibLaTeX field semantics on `parseBibtex`, the format list, modes and bounds on `parseBibliographicFile`, citation cluster shape on `renderCitations`, URL and size handling on `readEmbeddedMetadata`, writer details on `toBibtex` / `toRis` / `toCslYaml`). The README is now short, with long-form guides under `docs/`.

- [#194](https://github.com/thomasfosterau/effect-bib/pull/194) [`14dccd7`](https://github.com/thomasfosterau/effect-bib/commit/14dccd79cbf54d3949fa27958b835d69628e9679) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The schema-backed errors (`InputTooLarge`, `InvalidIdentifier`, `LookupFailed`, `RefusedUrl`) are branded, so a structurally similar object no longer type-checks as one. A CSL `season` or `circa` and an OpenAlex `publication_year` decode only as finite numbers.

- [#188](https://github.com/thomasfosterau/effect-bib/pull/188) [`df77fee`](https://github.com/thomasfosterau/effect-bib/commit/df77fee88462784b86d9acccbe13f69b8b16b1f7) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `parseBibliographicStream` finds each entry's start in a batch in constant time, so a chunk holding many entries is read in linear time. Streaming a 5 MB CSV in 1 MB chunks took about 12 s because each outcome scanned every start in its batch; it now takes under 2 s.

- [#165](https://github.com/thomasfosterau/effect-bib/pull/165) [`49b17e9`](https://github.com/thomasfosterau/effect-bib/commit/49b17e9d363989657a8fd82069694b56b8d2fb02) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Ship `CHANGELOG.md` in the published package, so the release notes can be read from `node_modules`.

- [#186](https://github.com/thomasfosterau/effect-bib/pull/186) [`f8eb2b8`](https://github.com/thomasfosterau/effect-bib/commit/f8eb2b88cac8f3520b160b9eec376d2e4a22fa21) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `parseCslYaml` reads long block sequences and mappings in linear time: the block readers no longer copy the remaining lines for every entry, so a flat list of 100,000 short entries parses in well under a second instead of about a minute. Output is unchanged.

## 0.1.0

### Minor Changes

- [#130](https://github.com/thomasfosterau/effect-bib/pull/130) [`7aa8ed9`](https://github.com/thomasfosterau/effect-bib/commit/7aa8ed9af476a1630983d6d1d32d7d62706e2136) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `parseBibtex` now reads BibLaTeX's field semantics as Pandoc does. Several fields of the records it produces change, so this is a breaking change for anyone who stores those records.

  What changes:

  - **List fields.**
    - `publisher`, `location` / `address`, `institution` and `organization` split at each top-level `and` and join with `; `: `Routledge and Kegan Paul` → `Routledge; Kegan Paul`.
    - The `publisher` is now every one of `school`, `institution`, `organization`, `howpublished` (unless it is a link) and `publisher` present, in that order, joined with `; `. It used to be the first present of `publisher`, `institution`, `school`, `organization`.
  - **Multi-volume works.**
    - A `@book` (or any uncontained entry) with a `maintitle` now has the `maintitle` as its `title` and its own title as the new CSL `volume-title`. It used to keep its own `title` and put the `maintitle` in `collection-title`.
    - A contained entry (`@inbook`, `@incollection`, `@inproceedings`, `@inreference`, …) with a `maintitle` has the `maintitle` as its `container-title` and its `booktitle` as the `volume-title`.
    - `collection-title` is now the `series` alone.
    - The container of an uncontained entry is its journal only; a `booktitle` on, say, a `@misc` now stays in `extra` as `tex.booktitle`.
    - `volume` and `part` read as `7.2`.
  - **Localisation keys** are spelled out:
    - `type` patent keys: `patentus` → `U.S. patent`, `patreqfr` → `French patent request`, …;
    - `pubstate`: `inpress` → `in press`, `inpreparation` → `in preparation`, …;
    - `series`: `newseries` → `new series`, and a bare number such as `3` → `3rd series`.
  - **Language.**
    - The legacy `hyphenation` field (an alias of `langid`) sets the `language`.
    - A `langidopts` `variant` sets a Babel language's region: `english` with `variant=british` → `en-GB`.
  - **LaTeX.** `\hyphen` decodes to `-`. `\mkbibquote` quotes its argument, as `\enquote` does, and `\mkbibemph` is italic under the `bibtexMarkup` option.

  `toBibtex` writes a record with a `volume-title` back as BibLaTeX's `maintitle` / `title` (or, in a contained entry, `maintitle` / `booktitle`).

  **Migration.** The `BiblioRecord` schema is unchanged; only the values `parseBibtex` produces from these fields change. Records already stored keep their old values: an old multi-volume book has `collection-title` set to its `maintitle` and no `volume-title`, and an old publisher list reads `X and Y`. To bring stored BibTeX imports in line, re-ingest them from their source `.bib`, or rewrite those fields. Code that reads `collection-title` as the multi-volume work should read `title` and `volume-title` (uncontained) or `container-title` (contained) instead.

- [#108](https://github.com/thomasfosterau/effect-bib/pull/108) [`1c5a1a3`](https://github.com/thomasfosterau/effect-bib/commit/1c5a1a350598c1d3d58025676a780b28c5028a75) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - BibTeX formatting as CSL markup, and fuller rich rendering. A new opt-in parse option, `bibtexMarkup`, keeps BibTeX's formatting in text fields as CSL rich-text markup (`\emph` / `\textit` → `<i>`, `\textbf` → `<b>`, `\textsc` → small caps, `\textsuperscript` / `\textsubscript` → `<sup>` / `<sub>`, a case-protecting `{DNA}` → `<span class="nocase">`, a literal `<` → `<span class="nocase"><</span>`); without it the output is unchanged. `toHtml` and `toMarkdown` flip-flop italics as citeproc-js does (italic inside italic renders upright: a `font-style:normal` span in HTML), and the Vancouver style renders rich output like APA's, so a title's `<sub>` / `<sup>` / `<i>` reach its HTML; its plain text is unchanged.

- [#129](https://github.com/thomasfosterau/effect-bib/pull/129) [`0711e39`](https://github.com/thomasfosterau/effect-bib/commit/0711e39ea10359370553117e064d7eeac60c1f69) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - BibLaTeX dates beyond EDTF level 0 now read as dates instead of a `literal`:

  - **Era years** are read with ISO 8601 / EDTF astronomical numbering and written as CSL counts BC years. `-0379` is 380 BC, stored as `-380`; `0000` is 1 BC, stored as `-1`. This matches Pandoc.
  - **A time of day** (`2001-01-03T17:07:34+05:00`) is dropped, and the date is kept.
  - **An open start** (`../2000`, `/1034`) becomes a range whose start is `0`, as Pandoc writes it, with the text kept in `raw`.
  - **Unspecified digits** (`199X`, `19XX`, `1999-XX`, `1999-01-XX`) become the date with the unspecified parts left out (unspecified year digits as zeros) and `circa: true`.

  EDTF level 2 quarters (`2002-33`) stay a `literal`.

- [`de4c12d`](https://github.com/thomasfosterau/effect-bib/commit/de4c12dd8b616b3e88b9a202662d0b31e466b63b) Thanks [@claude](https://github.com/claude)! - `parseBibtex` reads BibLaTeX's extended name format (biber's `\DeclareNameFormat` keys): a name such as `family=Rabble, given=Richard, prefix=von, useprefix=true` gives `{ family: "Rabble", given: "Richard", "non-dropping-particle": "von" }`. It reads the `family`, `given`, `prefix` and `suffix` parts, with braces protecting a value. A per-name `useprefix` overrides the entry's. Other keys, such as `given-i`, are ignored. Before this change such a name was read as words.

  A family name that opens with a braced particle ending in a hyphen or an apostrophe (`{al-}Hasan`, `{d'}Alembert`) now gives that particle as the non-dropping particle, as biber and Pandoc read it. Before this change the particle was read as part of the family name.

- [#90](https://github.com/thomasfosterau/effect-bib/pull/90) [`cf71b88`](https://github.com/thomasfosterau/effect-bib/commit/cf71b88e7ac31c4efeff9544f429f772dba25045) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `parseBibtex` reads BibTeX and BibLaTeX in full: `@string` macros and `#` concatenation (with the predefined month macros), LaTeX decoded to Unicode, BibTeX name rules (particles, `Jr`, braced corporate names as `literal`, `and others`), `crossref` / `xdata` inheritance with BibLaTeX's rules, the BibLaTeX field set (`journaltitle`, `location`, `urldate`, `series`, `edition`, `eprint`, `langid`, …), full `date-parts` from ISO 8601 / EDTF dates, and the BibTeX / BibLaTeX → CSL entry-type mapping Pandoc uses. Fields with no typed slot land in `extra` (CSL variables under their CSL name, the rest as `tex.<field>`). The import policy and `BiblioRecord`'s shape are unchanged, but parsed output changes: grouping braces are removed from values (`{Nested}` → `Nested`), a `von` part is a `dropping-particle` rather than part of the given name, pages read `1-20` for `1--20`, `@booklet` maps to `pamphlet`, and `@xdata` / `@set` entries yield no outcome.

- [#116](https://github.com/thomasfosterau/effect-bib/pull/116) [`eb057a3`](https://github.com/thomasfosterau/effect-bib/commit/eb057a3c41b8999ffaefa920a3b97b1cfe656e2e) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `BiblioLookup.byUrl(url)` and `lookupWebPage(client, url, options?)` fetch a publisher's page and read its embedded citation metadata with `readEmbeddedMetadata`, returning `Option<EmbeddedMetadata>` (`None` on a 404). The URL comes from the caller, so the fetch runs under a request policy built into the library. It accepts only `http(s)` URLs with no credentials and the default port. It refuses private, loopback, link-local (cloud metadata), unique-local, reserved and local-network hosts. It re-checks every redirect and follows each one by hand, at most five deep. It bounds the whole exchange, body included, to ten seconds and `MAX_INPUT_LENGTH` bytes, and it accepts only an HTML content type. A refused URL fails with the new `RefusedUrl { url, reason }` error, which joins `LookupError`. `LookupSource` gains `"web"`. The new `resolveAddresses` option on `BiblioLookupOptions` checks every address a host resolves to. Without it, host names are checked only as written, so a name that resolves to a private address is still fetched; a Worker cannot resolve DNS.

  `byDoiCsl` / `lookupDoiCsl` now run on the same policy. Their registration-agency redirect allow-list is unchanged. They gain the same time and size bounds, and they apply `resolveAddresses` to redirect hosts (`lookupDoiCsl` takes it as a new optional third argument).

  A hand-written implementation of the `BiblioLookup` service must add `byUrl`. Code that switches exhaustively over `LookupError` or `LookupSource` must handle the new members.

- [#92](https://github.com/thomasfosterau/effect-bib/pull/92) [`e345d0b`](https://github.com/thomasfosterau/effect-bib/commit/e345d0b680bdf03a71e8aae7c72a26e10c73d192) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - In-text citations and rich output. `renderCitations(clusters, records, options)` renders a document's citation clusters and bibliography in one pass: author-date grouping and disambiguation (more names, initials, then year suffixes the bibliography repeats), numeric first-citation numbering with range compression, note-style positions with "ibid.", locators, prefixes and suffixes, narrative citations, and `nocite`. References render to a format-neutral `RichText` AST (italics, links, small caps, …) with `toPlainText`, `toHtml` and `toMarkdown`; `renderReferenceRich` and `RenderedEntry.rich` expose it, and the existing string output is unchanged. Adds `chicagoNotesStyle` (Chicago notes and bibliography), the `note` style category, and optional `CitationStyle.reference` / `citation` and `Locale.ibid` / `locators` members.

- [#97](https://github.com/thomasfosterau/effect-bib/pull/97) [`df646d4`](https://github.com/thomasfosterau/effect-bib/commit/df646d40fbdb6cd1ce8b73aa6a7f818f642ac773) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `BiblioRecord` gains citation keys and the full CSL 1.0.2 variable set, and the file parsers gain a lenient mode, caller-set limits and source positions.

  **Record (wire shape).** Every new member is optional, so a record persisted in the earlier shape still decodes; `fromCslJson(toCslJson(record))` moves the CSL variables such a record kept in `extra` into their typed slots.

  - The CSL-JSON item `id` (`string | number`), `citation-key` and `categories`.
  - Every CSL 1.0.2 standard variable (`title-short`, `container-title-short`, `genre`, `medium`, `status`, `event-title`, `event-place`, `archive`, `archive_location`, `call-number`, `keyword`, `number-of-pages`, `collection-number`, `version`, `jurisdiction`, …), all 26 name variables (`collection-editor`, `director`, `interviewer`, `illustrator`, `recipient`, `reviewed-author`, `original-author`, `executive-producer`, `series-creator`, …) and the `available-date` date variable. The citation-time variables (`citation-number`, `first-reference-note-number`, `locator`, `year-suffix`) and `custom` stay in `extra`.
  - Validated `Pmid`, `Pmcid` and `Arxiv` brands with `decodePmid`, `decodePmcid` and `decodeArxiv`, and the matching `identifiers.pmid` / `pmcid` / `arxiv` slots. `fromCslJson` reads them from `PMID`, `PMCID` and an `arXiv:` `number` or arxiv.org `URL`, and `toCslJson` writes them back. A `PMID` / `PMCID` that does not validate is dropped, like a bad ISBN.
  - `fromCslJson` reads the legacy aliases `event`, `journalAbbreviation` and `shortTitle` into `event-title`, `container-title-short` and `title-short` when those are absent, and takes optional `RecordLimits` (`maxFieldLength`, `maxAuthors`). `sanitiseText` and `readCslNameArray` take an optional bound.

  **Parsing.** `parseBibliographicFile`, `parseBibtex`, `parseZoteroJson`, `parseCsv` and `parseRis` take optional `ParseOptions`:

  - `mode: "lenient"` keeps every entry without requiring a title or an ISBN or DOI, which a document's bibliography needs. CSL-JSON items are then read in full with `fromCslJson`. The default `"import"` mode keeps the import policy.
  - `maxRecords`, `maxInputLength`, `maxFieldLength` and `maxAuthors` default to today's constants.
  - Breaking: input over the input cap now yields one `{ outcome: "skipped", reason: "too-large" }` instead of `[]`, and entries past the record cap yield one trailing `"truncated"` outcome. Each parser now checks the input cap, not only `parseBibliographicFile`.
  - An entry's key (a BibTeX key, an RIS `ID`, a CSV `key` / `citation key` / `id` column, a CSL-JSON `id` / `citation-key`) is the record's `id` and `citation-key`.
  - BibTeX, RIS and CSV outcomes carry the entry's `position` (`{ offset, line, column }`).
  - `parseBibtex` puts the CSL variables it used to keep in `extra` (`title-short`, `genre`, `keyword`, `event-title`, …) into their typed slots, and an `arxiv` / `pubmed` eprint, `pmid` and `pmcid` into `identifiers`. An eprint or `pmid` that does not validate stays in `extra` as `tex.<field>`.

  **Rich text and dates.** Text variables may carry CSL-JSON's rich-text markup. `parseCslMarkup`, `toCslMarkup` and `stripCslMarkup` read it, write it back and strip it, and `RichText` gains a `NoCase` node (`noCase`). The built-in styles render the markup and sort and dedup on its plain text (`richField` reads markup, the new `plainField` strips it). `issuedYearText` renders a date range's years (`2001–2003`) and a `literal` date. `yearOf` falls back to the year in a `raw` date, and `endYearOf` returns a range's last year.

- [#18](https://github.com/thomasfosterau/effect-bib/pull/18) [`7ad23bf`](https://github.com/thomasfosterau/effect-bib/commit/7ad23bf097e29004d18c225338bdfb7267ac7119) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Requires `effect@>=4.0.0-rc.118` (the peer range). rc.118 moved the former `effect/unstable/*` modules to top-level paths, so the `./sources` entry imports `effect/http` and its emitted `dist/*.d.ts` reference that path. The root entry imports `effect` only.

- [#112](https://github.com/thomasfosterau/effect-bib/pull/112) [`a403681`](https://github.com/thomasfosterau/effect-bib/commit/a403681cdc08f091caa04bea7a7b5f895ef96257) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Embedded web metadata and DOI content negotiation. `readEmbeddedMetadata(html, options?)` reads a web page's citation metadata into records: the page's own record from its Highwire Press `citation_*` tags, schema.org JSON-LD (authors with ORCIDs, the periodical, volume and issue a work is part of) or Dublin Core tags, merged in that order, and one record per COinS span. It is pure and total, scans the page as text in linear time, and bounds the page length and the COinS record count. A record's `URL` is kept only as an absolute `http(s)` link. `ProvenanceSource` gains `"html"` for these records.

  `BiblioLookup` gains `byDoiCsl(doi)`, and `./sources` gains `lookupDoiCsl(client, doi)`: they fetch a DOI's CSL-JSON from `https://doi.org` by content negotiation, which the DOI's registration agency answers (Crossref, DataCite, mEDRA), so DataCite DOIs resolve too. Redirects are followed by hand, only over `https` to a known registration-agency host and at most five deep. `LookupSource` gains `"doi"`. A hand-written implementation of the `BiblioLookup` service must add the new method. Code that switches exhaustively over `ProvenanceSource` or `LookupSource` must handle the new members.

- [#3](https://github.com/thomasfosterau/effect-bib/pull/3) [`1f146f7`](https://github.com/thomasfosterau/effect-bib/commit/1f146f7d78a31faa9b77ec3d6af3840712bf4590) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Initial release, on Effect `4.0.0-rc.118`: the bibliographic toolkit extracted from the website application's `packages/biblio`, with its history.

  `.` (peer: `effect`; no HTTP surface):

  - `BiblioRecord` — a CSL-JSON superset as Effect Schema (closed CSL 1.0.2 item types, name and date variables), with checksummed `identifiers`, a source `provenance` envelope and an `extra` map that passes through CSL keys the model does not consume; `fromCslJson` / `toCslJson` at the interop boundary; the untrusted-text sanitisers.
  - `Isbn` / `Doi` / `Issn` / `Orcid` — branded, checksum-validated identifiers with lenient `decode*` decoders and the ISBN 10 ↔ 13 converters.
  - `parseBibliographicFile` — BibTeX, CSL-JSON (Zotero export), RIS and CSV → `BiblioRecord`, dependency-free, bounded.
  - `scoreMatch` / `isConfidentMatch` / `bestConfidentMatch` — fuzzy same-work scoring over title tokens, author surnames, year and identifiers.
  - `renderReference` / `renderBibliography` — pure `(records, style, locale) → string` with the built-in APA and Vancouver styles.

  `./sources` (peer: `effect`; imports `effect/http`):

  - `BiblioLookup` — the `Context.Service` over Effect's `HttpClient` (`byIsbnRecord` via OpenLibrary, `byDoiRecord` via Crossref, `byTitle` via OpenAlex), `biblioLookupClientLayer` / `biblioLookupLayer` (each built from the caller's `LookupContact`: every request sends `User-Agent: <product> (mailto:<email>)`, and OpenAlex requests also send `mailto=<email>`), the per-source lookup functions and response schemas, and the typed `InvalidIdentifier` / `LookupFailed` error channel.

- [#43](https://github.com/thomasfosterau/effect-bib/pull/43) [`ca9cf29`](https://github.com/thomasfosterau/effect-bib/commit/ca9cf29634cd8c7155b8e5db3e0e00ab49440546) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `BiblioLookup` identifies its requests with the caller's contact. `biblioLookupLayer` and `biblioLookupClientLayer` take `{ contact: LookupContact }` (`{ product, email }`): every request made through either layer sends `User-Agent: <product> (mailto:<email>)`, and OpenAlex requests also send `mailto=<email>`. `lookupOpenAlexByDoi` and `searchOpenAlexByTitle` take the contact as their third argument. The service key is `"@thomasfosterau/effect-bib/BiblioLookup"`.

- [#131](https://github.com/thomasfosterau/effect-bib/pull/131) [`53f89dd`](https://github.com/thomasfosterau/effect-bib/commit/53f89dd93c6e172220824b56d4de32f6bd457e29) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Two new input formats:

  - `parseMedline(content, options?)` reads PubMed / MEDLINE files (PubMed's `.nbib` export).
  - `parseRefer(content, options?)` reads Refer / EndNote tagged files.

  Each record carries its position. Both formats join `ImportFormat` (`"medline"`, `"refer"`), `parseBibliographicFile` and `detectFormat`, and `parseBibliographicStream` reads them record by record. `ProvenanceSource` gains `"medline"` and `"refer"`. Code that switches exhaustively over `ImportFormat` or `ProvenanceSource` must handle the new members.

- [#144](https://github.com/thomasfosterau/effect-bib/pull/144) [`69b1719`](https://github.com/thomasfosterau/effect-bib/commit/69b171902462af5b366afb017c08efd2bca6ee0a) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `ResolveAddresses`, the resolver `byUrl`, `byDoiCsl`, `lookupWebPage`, `lookupDoiCsl` and `biblioLookupLayer` accept, can no longer fail: its type is `(hostname) => Effect<readonly string[]>` instead of `Effect<readonly string[], unknown>`. A resolver whose lookup can fail answers that failure with no addresses (`Effect.orElseSucceed(() => [])`), which refuses the host as a failure did before. A resolver that fails no longer type-checks.

- [#107](https://github.com/thomasfosterau/effect-bib/pull/107) [`3d283ba`](https://github.com/thomasfosterau/effect-bib/commit/3d283bafd29d373d88df8d3cb4e2101dcc2131f4) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Effect and `Stream` front ends for the file parsers. `parseBibliographic(content, format, options)` returns the outcomes as an `Effect` that fails with the new typed `InputTooLarge` error instead of a `too-large` outcome. `parseBibliographicStream(chunks, format, options)` reads a `Stream` of text chunks and emits each entry's outcome as soon as it is complete — BibTeX (macros carried forward, `crossref` / `xdata` parents from a bounded window or awaited when they come later), RIS and CSV entry by entry with the whole-file parse's positions; CSL-JSON and CSL YAML whole. The pure parsers are unchanged.

- [#101](https://github.com/thomasfosterau/effect-bib/pull/101) [`685458e`](https://github.com/thomasfosterau/effect-bib/commit/685458e54a931695fb13c3481bbe3062d4c22639) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Writers and CSL YAML. `toBibtex(records, { dialect })` writes BibLaTeX (the default) or classic BibTeX: the CSL → entry-type mapping in reverse, LaTeX escaping, CSL markup as LaTeX commands with `nocase` spans as `{…}` case protection, accent commands in the ASCII `bibtex` dialect, and citation keys kept or generated (`authorYEARword`, letter suffixes on collision). `toRis(records)` writes RIS and `toCslYaml(records)` CSL YAML; `parseCslYaml` reads CSL YAML (Pandoc bibliography files and Markdown front matter), and `ImportFormat` gains `"csl-yaml"`. `detectFormat(content)` sniffs a file's format. `parseZoteroJson` now reads every item in full with `fromCslJson` in `import` mode too (full dates, every CSL variable), applying the import policy on top, and `fromCslJson` takes the first valid ISBN of a space- or comma-separated list. `parseRis` reads an RIS name's suffix (`Last, First, Suffix`).

### Patch Changes

- [#37](https://github.com/thomasfosterau/effect-bib/pull/37) [`5bd2086`](https://github.com/thomasfosterau/effect-bib/commit/5bd2086c917fbb77aaab2c877bd4d197d114343f) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The `@example` blocks in the TSDoc now state their expected values with `node:assert` instead of `console.log` and a `// →` comment, so `docgen` fails when an example's output changes.

- [#74](https://github.com/thomasfosterau/effect-bib/pull/74) [`f0f5c48`](https://github.com/thomasfosterau/effect-bib/commit/f0f5c489935ee22c95868b78599d822bfd0200e1) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `parseBibtex` scans entries and fields with an `@thomasfosterau/effect-parse` grammar instead of a hand-rolled scanner, adding that package as a dependency. Output is unchanged, except that brace nesting deeper than 32 levels now stops the scan like an unbalanced tail.

- [#124](https://github.com/thomasfosterau/effect-bib/pull/124) [`b1caaa0`](https://github.com/thomasfosterau/effect-bib/commit/b1caaa01b5e9c7e1507f8a825aca7f4c919d3e28) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `parseBibtex` and `parseBibliographicFile` read entries delimited by parentheses (`@article(key, …)`), which BibTeX and biber accept, as they read the braced form. This covers `@string(…)` and `@comment(…)` too. Before this change such an entry lost its fields. A parenthesised entry ends at the first `)` outside a brace group, as the stream's entry splitter already read it.

- [#125](https://github.com/thomasfosterau/effect-bib/pull/125) [`293a9e4`](https://github.com/thomasfosterau/effect-bib/commit/293a9e4ac790f2fbaff72a53b1d9e23fd6e90e73) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - A BibTeX verbatim field wrapped in extra brace groups, as some exporters write `doi = {{10.1016/…}}`, no longer loses its identifier. The groups that wrap the whole value are removed before `doi`, `issn`, `url` and the other verbatim fields are validated. A value such as `{a}{b}`, where no group wraps the whole value, is kept as written.

- [#23](https://github.com/thomasfosterau/effect-bib/pull/23) [`49814e2`](https://github.com/thomasfosterau/effect-bib/commit/49814e2aae29a502495f48954a4b5dbf216a6897) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Doc comments describe the API in the package's own vocabulary: every export's hover opens with a summary (including `bestConfidentMatch` and `sanitiseText`), module links resolve, and the plain-nullable returns (`isbnForms().isbn10`, `bestConfidentMatch`, `getStyle`, …) are documented as a stable contract.

- [#23](https://github.com/thomasfosterau/effect-bib/pull/23) [`110c55c`](https://github.com/thomasfosterau/effect-bib/commit/110c55c109bffd511118f5ebf8299269b6fbb60f) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The published tarball does not include the repository's agent guidance (`CLAUDE.md`); the consumer-facing contract it carried (wire compatibility, the plain-nullable returns) is in the README's Compatibility section.

- [#26](https://github.com/thomasfosterau/effect-bib/pull/26) [`daa36cf`](https://github.com/thomasfosterau/effect-bib/commit/daa36cf76da3a7083320fd85fc78a48da7ae30df) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Tested against effect 4.0.0; peer floor unchanged (`effect@>=4.0.0-rc.118`).

- [#98](https://github.com/thomasfosterau/effect-bib/pull/98) [`46922db`](https://github.com/thomasfosterau/effect-bib/commit/46922dbea0ed483d6dfb0cfcd6111e48ebd57dec) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Depends on `@thomasfosterau/effect-parse` 0.2.0 (was 0.1.0): the BibTeX grammars compile with `Compiler.closure` (still no `new Function`, so a Content Security Policy is unaffected), and `parseBibtex` stops scanning a document once it reaches the record cap instead of reading to the end. Output is unchanged.

- [#148](https://github.com/thomasfosterau/effect-bib/pull/148) [`eef4baf`](https://github.com/thomasfosterau/effect-bib/commit/eef4bafcd31c74d827fca5a22745e00d95fb22a2) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Update the `@thomasfosterau/effect-parse` dependency to 0.4.1.

- [#151](https://github.com/thomasfosterau/effect-bib/pull/151) [`d334a6f`](https://github.com/thomasfosterau/effect-bib/commit/d334a6f6c06c033871901d28bd47a646cd9254da) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Declare the `effect` peer as `^4.0.0` (was `>=4.0.0-rc.118`), per the peer-range policy: every stable Effect 4 release from 4.0.0 is supported (the 4.0 release candidates and future majors fall outside the caret), and the range is raised only when a dependency requires it. The type gate and the unit suites pass with `effect` 4.0.0.

- [#53](https://github.com/thomasfosterau/effect-bib/pull/53) [`2a05bd9`](https://github.com/thomasfosterau/effect-bib/commit/2a05bd962a2617facd6647dd7757d998eced5d47) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Each module's doc comment (its hover and its docgen page) opens with a summary in consumer vocabulary.

- [#146](https://github.com/thomasfosterau/effect-bib/pull/146) [`3e2d861`](https://github.com/thomasfosterau/effect-bib/commit/3e2d8616714c745aace6f662049557292b4f8d1d) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The first release is 0.1.0: every `@since` tag now reads `0.1.0`, and the doc comments no longer say which members were "added in 1.0.0", a version that was never published.

- [#94](https://github.com/thomasfosterau/effect-bib/pull/94) [`ded6456`](https://github.com/thomasfosterau/effect-bib/commit/ded64568547ef9b2625f882ff279ca705df4f024) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Decode LaTeX in BibTeX fields faster: each known command's parser is built once, instead of every time the command occurs. Field values decode about 20% faster on command-dense text, with the same output.

- [#88](https://github.com/thomasfosterau/effect-bib/pull/88) [`d98a8fc`](https://github.com/thomasfosterau/effect-bib/commit/d98a8fc12a374537d568d6b4e939282e3ad786c7) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - Upstream and file-import values are parsed with Effect Schema decoders instead of hand-rolled type checks; the decoded output is unchanged. Two fixes come with it: a type, style or reference-class lookup keyed by an inherited object key (`constructor`, `toString`, …) now falls back to the default instead of returning a function (`getStyle("toString")` is `undefined`; a Crossref / OpenAlex / RIS type of `"constructor"` maps to the fallback type). `isbnForms` now names its return type, `IsbnForms`, and `builtInStyles` is typed as its two entries (`apa`, `vancouver`) rather than an open string record; look a style up by arbitrary id with `getStyle`.

- [`922ee53`](https://github.com/thomasfosterau/effect-bib/commit/922ee534e6c26ba297857e455feec4863ec4df68) Thanks [@claude](https://github.com/claude)! - A BibLaTeX list field (`publisher`, `location` / `address`, `institution`, `organization`) is now clamped and charged to the decoding budget once, as a whole, before it is split. At most `maxAuthors` items are kept, and the joined text is clamped to the field length. The split is a single linear pass. Before this change a huge list field was split before any bound applied, and long runs of blanks could make the separator pattern backtrack quadratically.

- [#126](https://github.com/thomasfosterau/effect-bib/pull/126) [`af49f29`](https://github.com/thomasfosterau/effect-bib/commit/af49f293da24415ebf41e29a439ac2f4815ce9f5) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - The doc comments for `byUrl`, `lookupWebPage`, `ResolveAddresses` and `BiblioLookupOptions.resolveAddresses` now say that the resolver is a best-effort pre-check that does not stop DNS rebinding. Pinning the connection is the caller's transport's job. The README shows how to do that on Node with an undici `Agent` whose `connect.lookup` refuses non-public addresses, supplied through `biblioLookupClientLayer`.

- [#109](https://github.com/thomasfosterau/effect-bib/pull/109) [`1eabf59`](https://github.com/thomasfosterau/effect-bib/commit/1eabf5911583e0ee77721a785c9105bdd124565b) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `parseBibliographicStream` bounds its work across the whole stream: BibTeX macro expansion and inherited-field decoding spend one shared budget (growing with the input read) instead of a fresh one per batch, each parsed document stays within `maxInputLength` (a batch is split, and an entry whose context would not fit is read without it), the macros and parents re-read with each batch are limited to the ones its entries use and to a context budget of four times the input read, the cross-reference window is bounded by length as well as by count, and a CSL-JSON or CSL YAML stream fails with `InputTooLarge` as soon as it passes the cap rather than after reading everything.

- [#114](https://github.com/thomasfosterau/effect-bib/pull/114) [`166d41e`](https://github.com/thomasfosterau/effect-bib/commit/166d41e7bc34b5427eaaf949dc1d5040f03658d5) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `parseBibliographicStream` finds a BibTeX entry's context (the `@string` macros it uses and the parents it cross-references) by name rather than by scanning every definition, finds it once per distinct reference set in a batch, and charges the search to the stream's context budget, so a file with many macros or a large shared parent streams in linear time.

- [#127](https://github.com/thomasfosterau/effect-bib/pull/127) [`5bbc1af`](https://github.com/thomasfosterau/effect-bib/commit/5bbc1afcaa1d44aef2c76b9fc563813538816229) Thanks [@thomasfosterau](https://github.com/thomasfosterau)! - `parseBibliographicStream` now gives a `crossref` child the first entry with its parent's key, as `parseBibliographicFile` does, not the latest. When that entry leaves the stream's 1000-entry window, the child reads the next entry with the key that is still in it.
