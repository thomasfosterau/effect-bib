---
"@thomasfosterau/effect-bib": minor
---

`BiblioLookup.byTitleStream(query)` streams every candidate a title search finds, asking OpenAlex for a page of 100 only when the stream reaches it. Past the first page it needs `credentials.openAlexApiKey`. `streamOpenAlexByTitle` is the same search over a client of your own. An implementation of `BiblioLookup` of your own needs the new method.
