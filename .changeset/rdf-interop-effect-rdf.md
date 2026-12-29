---
"@thomasfosterau/effect-bib": minor
---

feat: add a `./rdf` entry (on `@thomasfosterau/effect-rdf` `^0.7.0` and `@thomasfosterau/effect-xml` `^0.6.0`, both optional peers, so the root entry stays light) implementing the RDF half of #110:

- **Zotero RDF** (`bib:`/`z:`/`dc:`/`foaf:`/`prism:` over RDF/XML): `Zotero.parseZoteroRdf` imports a Zotero RDF export into per-item `ParseOutcome`s, `Zotero.toZoteroRdf` exports records back.
- **`BiblioRecord` ↔ RDF `Dataset` mappings** over BIBO, FaBiO, Dublin Core terms, PRISM and schema.org: `Dataset.recordToDataset` / `recordFromDataset` / `recordsFromDataset`, published as JSON-LD (`toJsonLd` / `fromJsonLd`) or Turtle (`toTurtle` / `fromTurtle`), with SHACL validation via `Shacl.validateDataset` / `conformsToShacl` against a built-in shapes graph.
- **DOI content negotiation** for `text/turtle` (`Doi.lookupDoiTurtle`) and `application/ld+json` (`Doi.lookupDoiJsonLd`) alongside `byDoiCsl`, under the same agency allow-list, timeout and body cap.
- **RDFa / Microdata** embedded page metadata (`Embedded.parseEmbeddedRdf` / `embeddedRdfRecords` / `extractEmbeddedRdf`), read through effect-rdf's built-in `./rdfa` and `./structured` (a separate `effect-rdfa` package is not published; RDFa ships inside `@thomasfosterau/effect-rdf` 0.7.x).

All readers are total (malformed input is a `skipped` outcome, never a throw) and share the existing input / record caps. Records read from RDF are stamped with the closest existing `ProvenanceSource` literal (`csl-json` for Zotero RDF and DOI negotiation, `html` for page metadata); a dedicated literal would be a `BiblioRecord` wire-shape change and needs a major.
