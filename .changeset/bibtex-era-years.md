---
"@thomasfosterau/effect-bib": patch
---

`toBibtex` writes BC (negative CSL) years as ISO 8601 / EDTF astronomical years with the sign outside the padding (`-1` → `0000`, `-44` → `-0043`, `-380` → `-0379`), so `parseBibtex` reads them back unchanged instead of a year earlier or as a literal.
