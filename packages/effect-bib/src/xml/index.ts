/**
 * The XML import formats, EndNote XML and MODS, read with
 * `effect/encoding/Xml`. That module is experimental, so these parsers are
 * their own entry point and the root entry stays free of it. They return the
 * root entry's `ParseOutcome`s.
 *
 * @module effect-bib/xml
 * @since 0.3.0
 */

export {
  detectXmlFormat,
  parseBibliographicXml,
  parseEndnoteXml,
  parseMods,
  type XmlImportFormat,
} from "./xml.ts";
