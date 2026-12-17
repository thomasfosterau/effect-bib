---
"@thomasfosterau/effect-bib": minor
---

Read reading highlights: `parseKindleClippings` reads a Kindle `My Clippings.txt` and `parseReadwiseCsv` a Readwise CSV export into `HighlightOutcome`s, each `Highlight` carrying its text, note, book, location or page and date, with Kindle notes attached to the highlight they annotate. `highlightMatchInput` gives a highlight's book as a `MatchInput`, to file it under a stored record.
