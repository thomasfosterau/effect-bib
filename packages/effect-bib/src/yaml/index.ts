/**
 * YAML import formats read with `effect/encoding/Yaml`. That module is
 * experimental, so these readers and writers are their own entry point and
 * the root entry stays free of it. They use the root entry's records and
 * `ParseOutcome`s.
 *
 * @module effect-bib/yaml
 * @since 0.4.0
 */

export { type CffWriteOptions, parseCff, toCff } from "./cff.ts";
export { detectYamlFormat, parseBibliographicYaml, YamlImportFormat } from "./format.ts";
export { parseHayagriva, toHayagriva } from "./hayagriva.ts";
