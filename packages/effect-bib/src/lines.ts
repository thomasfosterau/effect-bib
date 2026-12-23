/**
 * What ends a line, shared by the whole-file readers and the streaming
 * splitter so both see the same lines: CRLF, a lone CR or a lone LF.
 * Internal; not exported from `.`.
 *
 * @copyright Thomas Foster
 * @module effect-bib/lines
 * @since 0.4.1
 */

/**
 * One line break, as a pattern source. A CR before an LF matches only as the
 * whole CRLF, so two of these in a row are always two breaks.
 *
 * @since 0.4.1
 */
export const LINE_BREAK = String.raw`(?:\r\n|\r(?!\n)|\n)`;
