---
"@thomasfosterau/effect-bib": patch
---

fix: `parseCff` and `parseHayagriva` refuse a YAML scalar with a run of more than 256 digits before decoding it, so a long digit run in a `CITATION.cff` no longer sends `effect/encoding/Yaml`'s number-shaped scalar check into quadratic time. Such an input is one `malformed` outcome; shorter digit runs parse as before.
