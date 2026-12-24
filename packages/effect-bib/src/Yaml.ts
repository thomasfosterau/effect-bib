/**
 * YAML import formats read with `effect/encoding/Yaml`. That module is
 * experimental, so these readers and writers are their own entry point and
 * the root entry stays free of it. They use `BiblioRecord`s and the
 * `Parse` module's `ParseOutcome`s.
 *
 * @module effect-bib/Yaml
 * @since 0.4.0
 */

export { type CffWriteOptions, parseCff, toCff } from "./yaml/cff.ts";
export { detectYamlFormat, parseBibliographicYaml, YamlImportFormat } from "./yaml/format.ts";
export { parseHayagriva, toHayagriva } from "./yaml/hayagriva.ts";
