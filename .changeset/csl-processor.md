---
"@thomasfosterau/effect-bib": minor
---

Rewrite the `./Csl` style processor, so that styles from the CSL repository render as they should.

- It covers CSL 1.0.2: names and et-al rules, dates and ranges, numbers and ordinals, text case, quotation marks, page ranges, sorting, disambiguation, year suffixes, cite collapsing, note positions and subsequent-author substitution. It passes 775 of the 845 tests of the official CSL test suite.
- `renderCitations` and `renderBibliography` hand a whole document to a style that has its own `process`, as every CSL style now does. A cluster takes a `note` number, for note styles.
- A dependent style fails with a `CslXmlError` whose `parent` names the style to load.
- `fromCslJson` reads date parts written as text (`[["2004", "5"]]`), and `parseCslMarkup` reads `<sc>` as small caps.

**Breaking, `./Csl` only:** the types of the parsed style and locale (`CslStyleAst`, `CslLocale` and their parts) have changed. So have the reasons of `CslXmlError` and the options of `CslLocale.term`. `styleAstOf` and `styleFromRoot` are gone (read `ast` of the style `CslStyle.fromXml` gives). `CslStyle.fromXml(xml).citationStyle` is used as before.
