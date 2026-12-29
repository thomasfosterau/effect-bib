/**
 * The CSL 1.0.2 style processor and CSL locales — the data-driven
 * counterpart of the hand-coded `apaStyle` / `vancouverStyle` in `./Render`.
 *
 * {@link CslStyle.fromXml} loads a style document from the
 * [CSL styles repository](https://github.com/citation-style-language/styles)
 * at runtime and wires it to the render engine's `CitationStyle` contract;
 * {@link CslLocale.fromXml} loads a locale document (terms, date formats,
 * punctuation-in-quote) with the `de-AT` → `de-DE` → `en-US` fallback chain.
 * This entry reads XML through the experimental `effect/encoding/Xml`, so —
 * like `./Xml` — it is a subpath of its own and the browser-safe root entry
 * never reaches it.
 *
 * @module effect-bib/Csl
 * @since 0.8.0
 */

export * from "./csl/ast.ts";
export * from "./csl/locale.ts";
export * from "./csl/style.ts";
export { CslXmlError } from "./csl/xml.ts";
