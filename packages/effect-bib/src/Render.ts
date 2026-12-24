/**
 * The render module — CSL records + a citation style → formatted references
 * and bibliographies.
 *
 * The engine is a **scoped Effect-native subset renderer**, chosen over
 * wrapping citeproc-js for a lean dependency footprint and bundle size,
 * determinism and no network at render time.
 *
 * Styles and locales are typed data inputs; rendering is pure and network-
 * free. Three built-in styles ship: `apaStyle` (author-date),
 * `vancouverStyle` (numeric) and `chicagoNotesStyle` (note).
 *
 * @copyright Thomas Foster
 * @module effect-bib/Render
 * @since 0.1.0
 */

export * from "./render/types.ts";
export * from "./render/locale.ts";
export * from "./render/format.ts";
export * from "./render/styles.ts";
export * from "./render/styles/apa.ts";
export * from "./render/styles/vancouver.ts";
export * from "./render/styles/chicago.ts";
export * from "./render/render.ts";
export * from "./render/rich.ts";
export * from "./render/markup.ts";
export * from "./render/citations.ts";
