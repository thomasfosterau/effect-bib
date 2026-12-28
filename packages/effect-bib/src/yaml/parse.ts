/**
 * The full-YAML read the `./Yaml` readers share, guarded against the decoder's
 * quadratic scalar resolution. Internal.
 *
 * @module effect-bib/yaml/parse
 * @since 0.7.1
 */

// The experimental Yaml module is the `./Yaml` entry point's reason to exist; CI pins a tested effect minor.
// @effect-diagnostics experimentalApiUsage:off
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Yaml from "effect/encoding/Yaml";

/**
 * The longest run of digits one scalar may hold before the input is refused
 * without decoding: no CFF or Hayagriva value is a number that long, and the
 * decoder's number-shaped scalar check backtracks quadratically on one.
 */
const MAX_DIGIT_RUN = 256;

/** A digit run longer than {@link MAX_DIGIT_RUN}, counting past YAML's `_` separators. */
const LONG_DIGIT_RUN = new RegExp(`(?:\\d_?){${MAX_DIGIT_RUN + 1},}`);

/**
 * Parses one YAML document, or `Option.none()` when it is malformed or holds
 * a digit run so long that decoding it would take quadratic time. The scan is
 * linear, so a hostile input is refused in time proportional to its length.
 *
 * @category internal
 * @since 0.7.1
 */
export function parseYamlDocument(input: string): Option.Option<unknown> {
  if (LONG_DIGIT_RUN.test(input)) return Option.none();
  return Result.getSuccess(Result.try({ try: () => Yaml.parse(input), catch: () => "malformed" }));
}
