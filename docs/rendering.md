# Rendering and citations

Reference and bibliography rendering, rich text, CSL markup and the document citation pass. All from `@thomasfosterau/effect-bib/Render`, except the citation readers (`/CitationSyntax`) and the CSL style processor (`/Csl`, below).

Snippets are excerpts of JSDoc `@example`s in the source, which CI compiles and executes (`vp run -r docgen`); variables an example defines earlier (`record`, `outcomes`, `article`, …) are elided here. Per-export detail (signatures, defaults, bounds) is in the doc comments, which show on hover and ship in the package `.d.ts`.

## Styles and references

**`renderReference(record, { style, locale? }): string`** and **`renderBibliography(records, options): RenderedBibliography`** — author-date styles sort by the style's `sortKey` and carry no label; numeric styles keep citation order and number each entry (`label: Option<string>`). **`bibliographyToText(bibliography)`** flattens to one line per entry. `locale` defaults to `enLocale`.

**`apaStyle`** (APA 7th, author-date), **`vancouverStyle`** (numeric) and **`chicagoNotesStyle`** (Chicago 17th notes and bibliography, a note style) are the built-ins; `builtInStyles` holds the three (`{ apa, vancouver, "chicago-notes" }`) and `getStyle(id)` looks a style up by any id (an `Option`, `Option.none()` when unknown). A `CitationStyle` is data — `{ id, title, category, renderReference, sortKey }`, optionally `reference` (rich output) and `citation` (in-text settings: et-al thresholds, affixes, delimiters, a note style's first and short forms) — so a consumer can supply its own without touching the engine, composing the `format.ts` primitives (`formatNameList`, `givenInitials`, `issuedYearText`, `pagesLabel`, `preferredUrl`, `dispatchRich`, …).

## CSL styles and locales (`/Csl`)

**`CslStyle.fromXml(xml, { locale? })`** loads a [CSL 1.0.2 style](https://github.com/citation-style-language/styles) at runtime. Its `citationStyle` works with every render function, and `ast`, `info` and `locale` are what it read. Pass it to **`renderCitations`** for a whole document: the style then decides the order, positions (`ibid`), disambiguation, year suffixes, collapsing and subsequent-author substitution, and the bibliography, all with their formatting in `rich`. A cluster's `note` is the number of the note it is in, which a note style's `near-note` and "see note 3" need.

A dependent style (one that only points at another, as most journals' do) fails with a `CslXmlError` whose `reason` is `dependent-style` and whose `parent` is the style to load in its place.

```ts
const { citationStyle } = Effect.runSync(CslStyle.fromXml(xml));
const { citations, bibliography } = renderCitations(
  [{ cites: [{ id: "harari", locator: "12-14" }] }],
  [["harari", sapiens]],
  { style: citationStyle },
);
assert.deepStrictEqual(
  citations.map(({ text }) => text),
  ["(Harari, 2015, pp. 12–14)"],
);
```

**`CslLocale.fromXml(xml)`** loads a [CSL locale](https://github.com/citation-style-language/locales) and **`CslLocale.resolve(id, locales)`** applies the fallback chain (`de-AT` → `de-DE` → `en-US`), merging inherited terms. `enCslLocale` is the built-in US-English locale, and what a style renders in unless `locale` names another. The locale files are CC BY-SA, so the package does not include them.

The processor runs against the [official CSL test suite](https://github.com/citation-style-language/test-suite); the tests it does not pass, and why, are listed in [its notes](../packages/effect-bib/tests/fixtures/csl/README.md). The entry reads XML through the experimental `effect/encoding/Xml`, so like `./Xml` it is a subpath of its own and the browser-safe root never reaches it.

## Rich text

`renderReferenceRich(record, options): RichText` is the same reference with its formatting kept (APA's italic titles, journals and volumes; a linked DOI), and every `RenderedEntry` carries `rich` beside `text`, and its `id` as an `Option` (`Option.some` from `renderCitations`, whose records have ids). `RichText` is a small format-neutral inline AST (`Text`, `Italic`, `Bold`, `SmallCaps`, `Superscript`, `Subscript`, `NoCase`, `Link`, `Display`) with `toPlainText`, `toHtml` (citeproc-js's markup; a link renders only for an `http(s)` or `mailto` URL) and `toMarkdown` adapters. Italics flip-flop as in citeproc-js: italic inside italic (a species name in an italic book title) renders upright, as a `font-style:normal` span in HTML and outside the emphasis in Markdown. The string functions are `toPlainText` over the same tree.

## CSL markup in fields

A record's text variables may carry CSL-JSON's rich-text markup (`<i>`, `<b>`, `<sup>`, `<sub>`, `<sc>`, `<span style="font-variant:small-caps;">`, `<span class="nocase">`), kept as text on the record as CSL-JSON keeps it. **`parseCslMarkup(value): RichText`** reads it (anything else that looks like a tag is literal text), **`toCslMarkup(rich)`** writes it back, and **`stripCslMarkup(value)`** is its plain text. All three built-in styles render it (`richField`; Vancouver's `<sub>` / `<sup>` survive in its rich output too), and sorting, plain-string output (`plainField`) and dedup read the plain text. Dates render a range's years (`2001–2003`) and a `literal` date as written.

```ts
const title = parseCslMarkup(
  'The <i>Escherichia coli</i> genome and <span class="nocase">DNA</span>',
);
assert.strictEqual(toPlainText(title), "The Escherichia coli genome and DNA");
assert.strictEqual(toHtml(title), "The <i>Escherichia coli</i> genome and DNA");
```

## Citations

**`renderCitations(clusters, records, { style, locale?, nocite? }): RenderedCitations`** renders a whole document's in-text citations and its bibliography in one pass. `records` is any iterable of `[id, record]` pairs (a `Map`); a cluster is `{ cites: [{ id, locator?, label?, prefix?, suffix?, mode? }] }`, with `mode` one of `normal`, `suppress-author`, `author-only` and `author-in-text` (narrative: `Ray (2004)`). Author-date styles sort and group a cluster's cites (`Smith, 2001, 2004`) and disambiguate across the document (more names, then initials, then a year suffix `2004a` the bibliography repeats); numeric styles number sources in order of first citation and compress runs (`[1–3, 5]`); note styles give a source's first note in full, later ones short, and a repeat "ibid.", with each cite's position reported. `nocite` (ids, or `"*"`) adds uncited records to the bibliography, and `missing` lists cited ids with no record.

```ts
const apa = renderCitations(clusters, records, { style: apaStyle });
assert.deepStrictEqual(
  apa.citations.map((citation) => citation.text),
  ["(Ray, 2004, p. 5; Smith, 2001, 2004b)", "Ray (2004)", "(Smith, 2004a)"],
);
assert.strictEqual(apa.bibliography.entries[3]?.text, "Smith, J. (2004b). Third.");
```

```ts
assert.strictEqual(
  renderReference(article, { style: apaStyle }),
  "Ray, O. (2004). Can loneliness be lethal? Nature, 431, 231-232. https://doi.org/10.1038/431231a",
);
assert.strictEqual(
  renderReference(article, { style: vancouverStyle }),
  "Ray O. Can loneliness be lethal? Nature. 2004;431:231-232.",
);
```

## Reading citations from text

**`CitationSyntax.pandoc(text)`** and **`CitationSyntax.latex(text)`** find the citations in a document's source and return them in order as `Result<ReadonlyArray<CitationOccurrence>, CitationSyntaxError>`. Each `CitationOccurrence` is a `cluster` for `renderCitations` and the `span` to replace with the rendered text.

```ts
const text = "Frogs sing [see @doe99, pp. 33-35 and *passim*; @smith04].";
const [found] = Result.getOrThrow(CitationSyntax.pandoc(text));
assert.deepStrictEqual(found?.cluster, {
  cites: [
    { id: "doe99", prefix: "see", label: "page", locator: "33-35", suffix: "and *passim*" },
    { id: "smith04" },
  ],
});
```

- **Locators.** A term and its number (`chap. 3`, `§§ 1.2`), or a number alone (a page), becomes `label` and `locator`. The terms are English, short or long. Anything else is the `suffix`. In Pandoc, `{…}` after the key marks a locator outright, and `{}` rules one out.
- **LaTeX commands.** `\cite`, `\parencite`, `\autocite`, `\footcite`, `\textcite`, `\citep` and `\citet`. `\textcite` and `\citet` give `author-in-text`, and a starred BibLaTeX command `suppress-author`. `\cites`, `\citeauthor` and the like are not read.
- **Failures.** A text over `MAX_INPUT_LENGTH` is `too-large`. A LaTeX citation command with a missing key or an unclosed argument is `malformed`, with its `offset`. In Pandoc, broken syntax is text.
- **Code.** Neither reader knows Markdown code or LaTeX verbatim text, so leave those out first.
