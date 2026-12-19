---
"@thomasfosterau/effect-bib": patch
---

Split the format readers out of the 1,500-line `src/parse.ts` into one module per format under `src/read/` (`bibtex`, `csl-json`, `csl-yaml`, `csv`, `ris`, `medline`, `refer`), mirroring `src/write/`. The shared outcome types, options, bounds, positions and record assembly live in `src/read/shared.ts`, and the tagged-line machinery the RIS, MEDLINE and Refer readers share on purpose in `src/read/tagged.ts`. `src/parse.ts` keeps the `parseBibliographicFile` dispatch and re-exports the readers, so the public API is unchanged: the emitted root `dist/index.d.ts` is byte-identical to the previous release and every export of `dist/parse.js` still resolves. A few previously private helpers are now exported from their `src/read/` module (marked `@category internal`) so the readers can share them.
