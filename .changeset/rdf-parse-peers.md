---
"@thomasfosterau/effect-bib": minor
---

Support effect-parse 0.8 to 0.11, and move the `./rdf` entry to effect-rdf `^0.8.0` and effect-xml `^0.9.0`.

**Breaking for `./rdf`:** its optional peers effect-rdf `^0.7.0` and effect-xml `^0.6.0` are no longer accepted, so upgrade both together. effect-rdf 0.8.0 needs effect-parse 0.7 or later. The other entries keep their effect-parse floor of `^0.4.1`.
