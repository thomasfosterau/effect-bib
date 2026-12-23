---
"@thomasfosterau/effect-bib": minor
---

New `CitationSyntax` module reads citations as writers type them into the clusters `renderCitations` takes, each with the span of source it came from.

- **`CitationSyntax.pandoc(text)`** reads Pandoc Markdown: `[see @doe99, pp. 33-35; -@smith04]`, `@doe99 [p. 33]`, `@{https://example.com}`.
- **`CitationSyntax.latex(text)`** reads `\cite`, `\parencite`, `\autocite`, `\footcite`, `\textcite`, `\citep` and `\citet`, with notes and several keys.
- **Locators.** `pp. 33-35`, `chapter 3` or a bare number becomes `label` and `locator`; the rest is the `suffix`.

It is also importable from `@thomasfosterau/effect-bib/CitationSyntax`.
