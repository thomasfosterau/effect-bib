/**
 * The reading-list CSV reader: a header row matched by column alias, then
 * one record per row. The row splitting and line reading are exported for
 * the streaming front end and the highlights reader.
 *
 * @copyright Thomas Foster
 * @module effect-bib/read/csv
 * @since 0.3.1
 */

import * as Array from "effect/Array";
import * as Iterable from "effect/Iterable";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as String from "effect/String";
import { rowBreak } from "../csv-rows.ts";
import { type CslName, parsePersonName } from "../Record.ts";
import {
  at,
  capped,
  endOutcomes,
  locator,
  type ParseOptions,
  type ParseOutcome,
  type Settings,
  settings,
  toOutcome,
  withinInputCap,
  skipped,
} from "./shared.ts";

/** A cell scan's state: the cells closed so far, the open cell's text and whether a quoted span just closed. */
interface CsvCells {
  readonly cells: string[];
  readonly cell: string;
  readonly joined: boolean;
}

/**
 * Reads one token of a CSV line: a comma (ends a cell), a quoted span, or
 * plain text. A quoted span runs to its closing quote (or the line's end
 * while it is open); two spans side by side are a `""` escape, which reads
 * as one quote between them.
 */
function csvToken(scan: CsvCells, token: string): CsvCells {
  if (token === ",") {
    // The cells grow in place: copying them per comma would be quadratic in a hostile line.
    scan.cells.push(scan.cell);
    return { cells: scan.cells, cell: "", joined: false };
  }
  if (token[0] !== '"') return { cells: scan.cells, cell: scan.cell + token, joined: false };
  const closed = token.length > 1 && token.endsWith('"');
  return {
    cells: scan.cells,
    cell: `${scan.cell}${scan.joined ? '"' : ""}${token.slice(1, closed ? -1 : undefined)}`,
    joined: closed,
  };
}

/**
 * Parses one CSV line into its cells, honouring `"…"` quoting and the
 * `""` escaped-quote convention. The line is read as a lazy stream of its
 * tokens (a quoted span, a comma, a run of anything else), so it costs
 * time in the number of tokens and holds no element per character; the
 * spans are unambiguous (`[^"]*` stops at the first quote), so no pattern
 * backtracks: a hostile line can't blow up CPU or memory.
 *
 * @category internal
 * @since 0.3.0
 */
export function parseCsvLine(line: string): string[] {
  const start: CsvCells = { cells: [], cell: "", joined: false };
  const end = Iterable.reduce(line.matchAll(/"[^"]*(?:"|$)|,|[^",]+/g), start, (scan, token) =>
    csvToken(scan, token[0]),
  );
  return [...end.cells, end.cell];
}

/**
 * One logical CSV row: its text and the offset of its first character.
 *
 * @category internal
 * @since 0.3.0
 */
export interface CsvRow {
  readonly text: string;
  readonly offset: number;
}

/**
 * Splits CSV content into logical rows. A quoted cell may span physical
 * lines (an embedded newline), so a row ends at the first line break outside
 * a quote (see {@link rowBreak}). Stops past `maxRows` rows.
 *
 * @category internal
 * @since 0.3.0
 */
export function splitCsvRows(content: string, maxRows: number): CsvRow[] {
  const rows = Array.unfold({ offset: 0, count: 0 }, ({ offset, count }) => {
    if (offset >= content.length || count > maxRows) return Option.none();
    const found = rowBreak(content, offset);
    const text = content.slice(
      offset,
      Option.match(found, { onNone: () => content.length, onSome: ([start]) => start }),
    );
    const next = Option.match(found, {
      onNone: () => content.length,
      onSome: ([, after]) => after,
    });
    return Option.some([
      { text, offset },
      { offset: next, count: count + (String.isNonEmpty(text) ? 1 : 0) },
    ] as const);
  });
  return rows.filter((row) => String.isNonEmpty(row.text));
}

/** Header aliases we accept for each logical column (lower-cased, trimmed). */
const CSV_COLUMNS = {
  title: ["title", "name"],
  author: ["author", "authors", "creator", "creators"],
  year: ["year", "date", "published", "publication year", "publicationyear"],
  publisher: ["publisher"],
  isbn: ["isbn", "isbn13", "isbn-13", "isbn10", "isbn-10"],
  issn: ["issn"],
  doi: ["doi"],
  key: ["key", "citation key", "citation-key", "citationkey", "id"],
} as const;

/** A logical CSV column name. */
type CsvColumn = keyof typeof CSV_COLUMNS;

/** Builds a logical-column → cell-index map from a header row. */
function csvHeaderIndex(header: readonly string[]): Partial<Record<CsvColumn, number>> {
  const normalised = header.map((h) => h.replace(/\s+/g, " ").trim().toLowerCase());
  return Record.fromEntries(
    Array.filterMap(
      Record.keys(CSV_COLUMNS),
      (key): Result.Result<readonly [CsvColumn, number], void> => {
        const aliases: readonly string[] = CSV_COLUMNS[key];
        const index = normalised.findIndex((h) => aliases.includes(h));
        return index === -1 ? Result.failVoid : Result.succeed([key, index] as const);
      },
    ),
  );
}

/** Structures a list of display-form names, bounded and empties dropped. */
function structuredNames(raw: readonly string[], maxAuthors: number): CslName[] {
  return Array.getSomes(Array.map(raw, parsePersonName)).slice(0, maxAuthors);
}

/**
 * Parses a reading-list CSV into per-entry {@link ParseOutcome}s. The first
 * row is a header; logical columns are matched by alias so column order is
 * irrelevant (a `key` / `citation key` / `id` column is the record's `id`
 * and `citation-key`). Authors in a single cell may be separated by `;` or
 * ` and `. A file with no header, or a header lacking a `title` column,
 * yields a single `malformed` outcome. The item type is inferred from the
 * identifier.
 *
 * @since 0.1.0
 */
export function parseCsv(content: string, options: ParseOptions = {}): ParseOutcome[] {
  return withinInputCap(content, settings(options), csvOutcomes);
}

/** The CSV outcomes of an input within the cap. */
function csvOutcomes(content: string, config: Settings): ParseOutcome[] {
  // The header, the cap, and one row more to tell a truncated file.
  const rows = splitCsvRows(content, config.maxRecords + 1);
  const first = rows[0];
  if (first === undefined) return [];
  const header = parseCsvLine(first.text);
  const index = csvHeaderIndex(header);
  if (index.title === undefined) return [skipped("malformed")];

  const cell = (cells: readonly string[], key: CsvColumn): Option.Option<string> =>
    Option.flatMap(Option.fromUndefinedOr(index[key]), (column) => Array.get(cells, column));
  const position = locator(content);
  const [body, truncated] = capped(rows.slice(1), config);

  const outcomes = Array.map(body, (row) => {
    const cells = parseCsvLine(row.text);
    const authorNames = Option.match(cell(cells, "author"), {
      onNone: (): string[] => [],
      onSome: (authorCell) =>
        // White space is collapsed first, so the separator never rescans a long run of it.
        authorCell
          .replace(/\s+/g, " ")
          .split(/ ?(?:;| and ) ?/i)
          .filter((part) => String.isNonEmpty(part.trim())),
    });
    const key = cell(cells, "key");
    const outcome = toOutcome(
      {
        type: Option.none(),
        title: cell(cells, "title"),
        subtitle: Option.none(),
        year: cell(cells, "year"),
        publisher: cell(cells, "publisher"),
        containerTitle: Option.none(),
        volume: Option.none(),
        issue: Option.none(),
        page: Option.none(),
        isbn: cell(cells, "isbn"),
        issn: cell(cells, "issn"),
        doi: cell(cells, "doi"),
        pmid: Option.none(),
        pmcid: Option.none(),
        arxiv: Option.none(),
        id: key,
        citationKey: key,
        names: structuredNames(authorNames, config.maxAuthors),
        editors: [],
      },
      "csv",
      config,
    );
    return at(outcome, position(row.offset));
  });
  return endOutcomes(outcomes, truncated);
}
