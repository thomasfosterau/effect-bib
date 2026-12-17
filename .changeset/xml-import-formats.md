---
"@thomasfosterau/effect-bib": minor
---

Add EndNote XML and MODS import in a new `./xml` entry point: `parseEndnoteXml`, `parseMods`, `parseBibliographicXml` and `detectXmlFormat`. Each returns an `Effect` of the root entry's `ParseOutcome`s that never fails; a document that is not well-formed, or that uses an entity reference (which is never expanded), keeps the records before the fault and ends with one `malformed` outcome. Records are stamped with the new `provenance.source` values `"endnote-xml"` and `"mods"`.

The parsers read with `effect/encoding/Xml`, which is experimental, so the root entry stays free of it and the `effect` peer floor rises to `^4.0.6`, the release that added it.
