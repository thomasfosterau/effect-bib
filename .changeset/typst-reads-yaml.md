---
"@thomasfosterau/effect-bib": minor
---

The `./yaml` entry point now reads and writes Hayagriva, the YAML bibliography format of Typst.

- **`parseHayagriva(content, options?)`** reads each entry into a record. Its parents become the container, series, event and original-publication variables, and decide its type.
- **`toHayagriva(records)`** writes a file Typst's `#bibliography` reads, leaving out any value that would make Typst reject the file.
- **`detectYamlFormat`** and **`parseBibliographicYaml`** know the new `"hayagriva"` format, and records carry the new `provenance.source` value `"hayagriva"`.
