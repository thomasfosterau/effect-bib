---
"@thomasfosterau/effect-bib": patch
---

Fix the RIS writer emitting BC (negative) years malformed: `risDate` padded a negative year with `padStart(4, "0")`, producing `0-44/03/15/` for 44 BC. Years now write astronomically numbered, as the BibTeX writer does (CSL `-44` → `-0043`), with the sign outside the four-digit padding, in both `PY` and `DA`. The RIS reader converts astronomical years back to CSL years, so `parseRis(toRis(records))` keeps era years.
