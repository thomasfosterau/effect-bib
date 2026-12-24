# Parsing and writing

Reading BibTeX, RIS, CSV, CSL-JSON, CSL YAML, MEDLINE and Refer files into records, and writing records back out. The readers are in `@thomasfosterau/effect-bib/Parse` and `/Streaming`, the writers in `/Write` and the highlight readers in `/Highlights`; EndNote XML / MODS are in `/Xml`, and CITATION.cff and Hayagriva in `/Yaml`.

Snippets are excerpts of JSDoc `@example`s in the source, which CI compiles and executes (`vp run -r docgen`); variables an example defines earlier (`record`, `outcomes`, `article`, …) are elided here. Per-export detail (signatures, defaults, bounds) is in the doc comments, which show on hover and ship in the package `.d.ts`.

## Formats, options and outcomes

**`parseBibliographicFile(content, format, options?): ParseOutcome[]`** — `format` is `ImportFormat` (`"bibtex" | "zotero-json" | "csl-yaml" | "csv" | "ris" | "medline" | "refer"`); the per-format parsers `parseBibtex`, `parseZoteroJson`, `parseCslYaml`, `parseCsv`, `parseRis`, `parseMedline`, `parseRefer` (each `(content, options?)`) are exported too, and **`detectFormat(content): Option<ImportFormat>`** guesses the format from the content. Pure and network-free; the BibTeX scanner is a grammar in [`@thomasfosterau/effect-parse`](https://github.com/thomasfosterau/effect-parse) combinators, with brace nesting capped at 32 levels (deeper nesting stops the scan like an unbalanced tail). One `ParseOutcome` per source entry: `{ outcome: "parsed", record, position }` or `{ outcome: "skipped", reason: SkipReason, position }`, where `position` is an `Option` of the entry's `SourcePosition` (`{ offset, line, column }` of a BibTeX entry's `@`, an RIS `TY` line, the first line of a MEDLINE or Refer record, or a CSV row; `Option.none()` for CSL-JSON, CSL YAML and an outcome about the whole file). An entry's key (BibTeX's citation key, RIS `ID`, a CSV `key` / `citation key` / `id` column, CSL-JSON `id` / `citation-key`) is the record's `id` and `citation-key`.

`options` is a `ParseOptions`: `mode` (`ParseMode`) and the bounds. In the default `"import"` mode a record needs a title and at least one dedup identifier (ISBN or DOI), else it is skipped (`"no-title"` / `"no-identifier"`); in `"lenient"` mode every entry the format admits is a record, as a document's bibliography needs. CSL-JSON and CSL YAML items are read in full with `fromCslJson` in either mode (an item with no `type` takes one from its identifier in `"import"` mode). `maxRecords` (default `MAX_RECORDS`, 5000), `maxInputLength` (default `MAX_INPUT_LENGTH`, 8,000,000 code units), `maxFieldLength` and `maxAuthors` set the bounds; input over the input cap is one `"too-large"` outcome, and entries past the record cap one trailing `"truncated"` outcome. `"malformed"` marks an entry (or a whole JSON or CSV file) that could not be read.

```ts
const outcomes = parseBibliographicFile(bibtex, "bibtex");
assert.deepStrictEqual(
  outcomes.map((outcome) => outcome.outcome),
  ["parsed", "skipped"],
);
assert.strictEqual(outcomes[1].outcome === "skipped" ? outcomes[1].reason : undefined, "no-title");
```

## MEDLINE and Refer

**`parseMedline(content)`** reads a PubMed / MEDLINE file (PubMed's `.nbib` "Citation manager" export): one record per paragraph of `TAG - value` lines, a value continuing on indented lines. `TI` (or a book's `BTI`) is the title; `FAU` (else `AU`, `Family Initials`) and `CN` the authors, `FED` / `ED` the editors; `JT` (or `TA`) the journal; `VI`, `IP`, `PG` and the year of `DP` the volume, issue, pages and date; the `[doi]` of `LID` / `AID` the DOI; `IS` and `ISBN` the ISSN and ISBN; `PMID` the record's `id` and its `pmid`, with `PMC` its `pmcid`. A record with a journal is an `article-journal`, a titled one in a book (`BTI`) a `chapter`, a book alone a `book`. **`parseRefer(content)`** reads Refer / EndNote tagged files: one record per paragraph of `%X value` lines, an untagged line continuing the previous value. `%0` (EndNote's reference type, else inferred from `%J` or `%B`) is the type; `%T`, `%A`, `%E`, `%J` (or a book's `%B`), `%V`, `%N`, `%P`, the year of `%D`, `%I`, `%@` (ISBN and ISSN), `%R` (DOI) and `%F` (or `%L`) as the `id` and `citation-key`. Records are stamped `provenance.source` `"medline"` / `"refer"`, and both stream record by record in `parseBibliographicStream`.

## EndNote XML and MODS

The XML formats are the `./Xml` entry point, since they read with `effect/encoding/Xml`, which is experimental. Each parser returns an `Effect` of the same `ParseOutcome`s that never fails, and takes the same `ParseOptions`. **`parseEndnoteXml(content)`** reads EndNote's XML export: `ref-type`'s `name` (the names of Refer's `%0`) is the type, `titles/title` the title, `contributors/authors` the authors (an Edited Book's are its editors) and `secondary-authors` the editors, `titles/secondary-title` (or `periodical/full-title`) the container, then `volume`, `number`, `pages`, the year of `dates/year`, `publisher`, `isbn` (ISBN and ISSN), `electronic-resource-num` (DOI) and `label` (or `rec-number`) as the `id` and `citation-key`. **`parseMods(content)`** reads MODS, a `<modsCollection>` or one `<mods>`, under any namespace prefix: the main `titleInfo`, authors and editors by `role` (no role reads as an author), the type from a known `genre` or from the `relatedItem type="host"` (a part of a serial is a journal article, of anything else a chapter), the host's title as the container, `originInfo`, `part` details and page `extent`, and the `isbn`, `issn`, `doi`, `pmid`, `pmcid` and `arxiv` `identifier`s. `detectXmlFormat` tells the two apart by their root element, and `parseBibliographicXml(content, format)` dispatches.

The decoder never expands an entity, so a document that uses one (an XXE attempt included) is `malformed`, as is one that is not well-formed: the records before the fault are kept, then one `malformed` outcome ends the list. Each `position` is `Option.none()`.

## BibTeX

**`parseBibtex(content)`** reads BibTeX and BibLaTeX in full: `@string` macros (and the predefined `jan` … `dec`) with `#` concatenation; LaTeX decoded to Unicode (`{\"o}` → `ö`, `--` → `–`, `\emph{…}` → its text; grouping braces are removed, so `{DNA}`'s case protection is dropped, unless the `bibtexMarkup` option is on); BibTeX name rules (`von Last, Jr, First`, a braced corporate name as a `literal`, `and others` as `extra["tex.others"]`); `crossref` and `xdata` inheritance with BibLaTeX's rules (an `@inbook` takes its parent book's `title` as its container title); BibLaTeX's fields and dates (`journaltitle`, `location`, `urldate`, EDTF ranges as full `date-parts`, arXiv `eprint`s); and the BibTeX / BibLaTeX → CSL entry-type mapping Pandoc and citeproc-js use. BibLaTeX's field semantics follow Pandoc's reading: the list fields `publisher`, `location` / `address`, `institution` and `organization` split at each top-level `and` and join with `; ` (`Routledge and Kegan Paul` → `Routledge; Kegan Paul`), and the publisher is every one of `school`, `institution`, `organization`, `howpublished` and `publisher` present, in that order; a multi-volume `@book` (one with a `maintitle`) takes the `maintitle` as its `title` and its own title as the `volume-title`, while a contained entry (`@inbook`, `@incollection`, …) takes the `maintitle` as its `container-title` and its `booktitle` as the `volume-title`; `collection-title` is the `series` alone; `volume` and `part` read as `7.2`; the localisation keys are spelled out (`type = {patentus}` → `U.S. patent`, `pubstate = {inpress}` → `in press`, `series = {newseries}` → `new series`, `series = {3}` → `3rd series`); and the language is `langid`, else the legacy `hyphenation`, else `language`, with a `langidopts` `variant` setting a Babel language's region (`english` with `variant=british` → `en-GB`). Fields with a CSL variable fill it (`shorttitle` → `title-short`, `keywords` → `keyword`, `type` → `genre`, `eventtitle` → `event-title`, …), an `eprint` of type `arxiv` / `pubmed` and the `pmid` / `pmcid` fields fill `identifiers` when they validate, and any other field lands in `extra` as `tex.<field>`; only `file` is dropped.

With **`bibtexMarkup: true`** (opt-in; the default output is unchanged) text fields keep BibTeX's formatting as CSL markup: `\emph{…}` / `\textit{…}` → `<i>…</i>`, `\textbf{…}` → `<b>`, `\textsc{…}` → a small-caps span, `\textsuperscript{…}` / `\textsubscript{…}` → `<sup>` / `<sub>`, and a case-protecting `{DNA}` → `<span class="nocase">DNA</span>`. CSL markup has no escape, so a literal `<` in the BibTeX text is written as `<span class="nocase"><</span>`, which reads back as `<`, never as a tag. `toBibtex` writes the same markup back as LaTeX, so the two round-trip.

```ts
const chapter = outcomes[1].outcome === "parsed" ? outcomes[1].record : undefined;
assert.strictEqual(chapter?.title, "Schön's Method");
assert.strictEqual(chapter?.["container-title"], "The Oxford Handbook");
assert.deepStrictEqual(chapter?.author, [
  { family: "Berg", given: "Anna", "dropping-particle": "van der" },
]);
assert.deepStrictEqual(chapter?.extra, { "tex.others": ["author"] });
assert.strictEqual(chapter?.["citation-key"], "chapter");
assert.deepStrictEqual(outcomes[1].position, Option.some({ offset: 168, line: 3, column: 1 }));

// A document's bibliography: no identifier needed.
const [thesis] = parseBibtex(
  "@phdthesis{doe2020, title = {On Things}, author = {Doe, Jane}, school = {MIT}, year = 2020}",
  { mode: "lenient" },
);
assert.strictEqual(thesis.outcome === "parsed" ? thesis.record.genre : undefined, "PhD thesis");
```

## CSL YAML

**`parseCslYaml(content)`** reads CSL YAML: a Pandoc bibliography file, or a Markdown document's front matter, holding `references:` (or a bare list of items). It reads the YAML subset bibliographies are written in (block mappings and lists, one-line flow lists, plain, quoted and block scalars, comments); anything else (anchors, aliases, tags) is one `"malformed"` outcome rather than a misreading.

## CITATION.cff

The `./Yaml` entry point reads CFF with full YAML through `effect/encoding/Yaml`, which keeps that experimental module out of the root entry. **`parseCff(content, options?)`** returns the root work, then `preferred-citation`, then `references`. Only the preferred citation's parsed outcome has `preferred: true`. **`detectYamlFormat(content)`** recognises a top-level `cff-version:` key (and Hayagriva, below), and **`parseBibliographicYaml(content, format, options?)`** dispatches to the reader. `Parse`'s `detectFormat` and `parseBibliographicFile` deliberately keep their existing format union.

The root's `type` maps `software` and `dataset` to the same CSL types and defaults to `software`; common reference types map to their CSL equivalents. `title`, `version` and `abstract` map directly. Person `authors` / `editors` map `family-names`, `given-names`, `name-particle` (to `non-dropping-particle`), `name-suffix` and validated ORCIDs; an entity `name` becomes a CSL `literal`. `date-released`, then `date-published`, then `year`, supplies `issued` as `date-parts`.

The first valid top-level / `identifiers` DOI supplies `identifiers.doi`. `url`, then an identifier of type `url`, then `repository-code` supplies `URL`; the repository URL also survives as `extra["cff.repository-code"]`. SPDX `license` uses the record's native `license` slot (lists join with `OR`), and `keywords` joins with `, ` in `keyword`. The root `message` survives as `extra["cff.message"]`. Common reference `journal`, `volume`, `issue`, `pages`, `publisher`, `isbn` and `issn` fields map to their CSL equivalents. Contacts, commits, identifier descriptions, scope text and other unmodelled keys are dropped; this is not full CFF JSON Schema validation.

Parsing is total and takes the same `ParseOptions` bounds as the readers in `Parse`. Malformed YAML or a missing / unsupported `cff-version` is one `malformed` outcome; a bad field is dropped without discarding valid siblings. The default `import` mode still requires a title and ISBN / DOI, so use `mode: "lenient"` for the common software case described only by a URL or repository. Input, record, author and field caps apply, with `too-large` and `truncated` outcomes as elsewhere.

**`toCff(record, { message? })`** writes CFF 1.2.0 with the required `cff-version`, `message`, `title` and `authors`, plus the mapped fields present on the record. It writes person and entity authors, ORCIDs, version, complete ISO `YYYY-MM-DD` date parts, DOI, URL, repository-code, license, abstract and keywords. The message option overrides `extra["cff.message"]` and the built-in default. A record without a usable title or author returns `""` rather than invalid CFF. Preferred citations, references, unrelated CSL fields, partial / literal / raw dates, provenance and unrelated `extra` keys are not written; CSL markup is stripped.

## Hayagriva

The `./Yaml` entry also reads and writes Hayagriva, the YAML bibliography format of [Typst](https://typst.app). **`parseHayagriva(content, options?)`** gives one outcome per entry, in the file's order except that keys that look like integers come first, and **`detectYamlFormat`** recognises an entry by its `type`.

An entry's parents become the container, collection, event and original variables, and decide its CSL type; the [mapping tables](compatibility.md#hayagriva-mapping) give the details. Case-protected text (`{…}` or `verbatim: true`) reads as plain text, or as CSL's `nocase` span with `bibtexMarkup: true`, as BibTeX's braces do. Typst math keeps its dollars and is not evaluated. A file that is not YAML, is not a mapping, or repeats a key is one `malformed` outcome. Quote a decimal serial number: YAML reads `serial: 1.10` as `1.1` (`arxiv` numbers are restored).

**`toHayagriva(records)`** writes a file for `#bibliography("refs.yml")`, with the keys `toBibtex` would give. Typst rejects a whole file for one field it cannot read, so a value that does not fit its field is left out.

## As an Effect, and streaming

**`parseBibliographic(content, format, options?): Effect<ParseOutcome[], InputTooLarge>`** is the same parse as an `Effect`, failing with the typed `InputTooLarge` error (`{ format, maxInputLength, message }`) where the pure parser yields a `"too-large"` outcome. **`parseBibliographicStream(chunks, format, options?): Stream<ParseOutcome, E | InputTooLarge, R>`** reads a large file as a `Stream` of text chunks and emits each entry's outcome as soon as the entry is complete, so the file never has to be in memory at once: BibTeX, RIS, CSV, MEDLINE and Refer stream entry by entry with the whole-file parse's outcomes and positions, for a malformed file too (BibTeX `@string` macros carried forward; a `crossref` / `xdata` child read with its parent from a window of the last 1000 entries, or held back until a later parent arrives); CSL-JSON and CSL YAML are read whole at the end. In a stream, `maxInputLength` bounds the text held at once (an unfinished entry, the macros, the waiting children), not the whole stream, and the record cap ends the stream with one `"truncated"` outcome.

```ts
const chunks = Stream.fromIterable([
  '@string{ups = "Oxford Univ',
  'ersity Press"}\n@book{a, title = {First}, publisher = ups, isbn = {9780199695836}}\n@bo',
  "ok{b, title = {Second}, isbn = {9780062316097}}",
]);
const outcomes = Effect.runSync(Stream.runCollect(parseBibliographicStream(chunks, "bibtex")));
assert.strictEqual(
  outcomes[0].outcome === "parsed" ? outcomes[0].record.publisher : undefined,
  "Oxford University Press",
);
assert.deepStrictEqual(outcomes[1].position, Option.some({ offset: 108, line: 3, column: 1 }));
```

## Reading highlights

**`parseKindleClippings(content, options?)`** reads a Kindle `My Clippings.txt` and **`parseReadwiseCsv(content, options?)`** a Readwise CSV export (which also carries Kobo's, Apple Books' and other readers' highlights) into `HighlightOutcome`s: `parsed` with a `Highlight` (the text, the reader's note, the book's title, authors and ASIN, the Kindle location or page, the date, colour and tags, each absent value an `Option`), or `skipped` with a reason (`bookmark`, `no-text`, `malformed`, and `too-large` / `truncated` as for records). A Kindle note is attached to the highlight it annotates, the one beside it in the same book whose location range holds it. The options bound the input, the entries, each highlight's text and its authors. To file a highlight under a stored book, score **`highlightMatchInput(highlight)`** against the records with `bestConfidentMatch`.

```ts
const [outcome] = parseKindleClippings(
  "Sapiens (Harari, Yuval Noah)\n- Your Highlight on page 12 | Location 180-182\n\nCulture tends to argue…\n==========",
);
assert.deepStrictEqual(
  outcome.outcome === "parsed" ? outcome.highlight.location : undefined,
  Option.some({ start: 180, end: Option.some(182) }),
);
```

## Writing

**`toBibtex(records, { dialect? }): string`** writes a `.bib` document, the inverse of `parseBibtex`. `dialect` is `"biblatex"` (the default: BibLaTeX's entry types and fields, ISO 8601 / EDTF `date`, UTF-8 text) or `"bibtex"` (the classic entry types, `year` / `month` / `day`, `journal`, `address`, and ASCII text with accent commands, `ö` → `{\"o}`). CSL markup becomes LaTeX (`<i>` → `\emph{…}`, a `nocase` span → a case-protecting `{…}` group), the specials are escaped, and the `tex.<field>` passthrough `parseBibtex` kept is written back. Each entry's key is the record's own `citation-key` (or string `id`), cleaned of characters a key cannot hold, else a generated `authorYEARword` key; a key already used gets a letter suffix (`darwin1859origin`, `darwin1859origina`). A record with a `volume-title` is written, in the BibLaTeX dialect, as a `maintitle` and a `title` (or, in a contained entry, a `maintitle` and a `booktitle`), the reader's mapping in reverse. What BibTeX cannot hold (ORCIDs, `categories`, the CSL variables with no BibLaTeX field) is left out.

```ts
const bib = toBibtex([record]);
assert.strictEqual(bib.split("\n")[0], "@article{berg2004dna,");
assert.ok(bib.includes("  title = {The {DNA} of Schön},"));
assert.ok(bib.includes("  date = {2004-03},"));

// Classic BibTeX: ASCII, with accent commands and `year` / `month`.
const classic = toBibtex([record], { dialect: "bibtex" });
assert.ok(classic.includes('  title = {The {DNA} of Sch{\\"o}n},'));
assert.ok(classic.includes("  month = mar,"));
```

### Citation key patterns

**`citationKeys(records, { pattern?, regenerate? })`** exposes the key generator used by `toBibtex`, which accepts the same options. The default `CitationKeyPattern.default` is exactly the original lower-case `authorYEARword` behavior. `regenerate: false` (the default) keeps a record's own cleaned `citation-key` / string `id`; `true` replaces it. `CitationKeyPattern.parse(source)` compiles a pattern or returns an `InvalidKeyPattern` with the UTF-16 `offset` of bad syntax, an unsupported marker, or an unsupported modifier—patterns never fail later at write time.

The documented JabRef subset accepts literal text; special `[auth]`, `[authors]`, `[authEtAl]`, `[authorsN]`, `[title]`, `[shorttitle]`, `[veryshorttitle]` and `[firstpage]`; and generic entry fields including `[YEAR]`, `[MONTH]`, `[DAY]`, `[AUTHOR]`, `[journal]`, `[volume]`, `[issue]`, `[pages]`, `[doi]`, `[isbn]`, `[issn]` and `[url]`. Special marker names are case-sensitive; generic fields are case-insensitive. Authors fall back to editors. Title markers use the original stop-word list (`a`, `an`, `the`, `on`, `of`, `and`, `in`, `to`, `for`, `at`), `shorttitle` takes three significant words and `veryshorttitle` one. `firstpage` is the lowest page number.

Modifiers run left to right: `:lower`, `:upper`, `:abbr` (the initial of each whitespace-separated word), and `:truncateN`. Expansion happens before final cleaning, so `[journal:abbr]` reads `Journal of Fish Biology` as `JoFB`. Every generated key then loses the BibTeX-unsafe whitespace, comma, brace, parenthesis, quote, `#`, `%`, apostrophe, `=`, backslash and `~` characters; an empty result is `ref`. Collision suffixes remain `a` … `z`, `aa` …, applied after cleaning. Patterns are bounded to 1024 characters and 128 parts; author counts and truncation lengths are at most 1,000,000. Better BibTeX formulas, `:regex`, and arbitrary regular expressions are outside the subset.

**`toRis(records): string`** writes RIS (CRLF line ends, `Last, First, Suffix` names, `PY` / `DA` dates, `SP` / `EP` pages, plain text), and **`toCslYaml(records): string`** writes CSL YAML: a `references:` list between `---` and `...`, both a Pandoc bibliography file and a front-matter block. For each format, `parse(write(records))` keeps every field the format models.
