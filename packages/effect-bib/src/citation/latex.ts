/**
 * The LaTeX citation commands of BibLaTeX and natbib.
 *
 * @module effect-bib/citation/latex
 * @since 0.5.0
 */

import * as Compiler from "@thomasfosterau/effect-parse/Compiler";
import * as Parser from "@thomasfosterau/effect-parse/Parser";
import * as Token from "@thomasfosterau/effect-parse/Token";
import * as Array from "effect/Array";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as String from "effect/String";
import { decodeLatex } from "../bibtex/latex.ts";
import { braced } from "../bibtex/scan.ts";
import type { CitationOccurrence } from "../CitationSyntax.ts";
import type { CiteMode } from "../render/citations.ts";
import { citeWith, type Pinpoint, splitLocator } from "./locator.ts";

/** How a command cites, plain and starred. */
interface Command {
  readonly plain: CiteMode;
  readonly starred: CiteMode;
}

/** BibLaTeX's starred commands leave the author out. */
const PARENTHETICAL: Command = { plain: "normal", starred: "suppress-author" };

/** natbib's star prints every author, which a cite cannot say, so it changes nothing. */
const NATBIB: Command = { plain: "normal", starred: "normal" };

const NARRATIVE: Command = { plain: "author-in-text", starred: "author-in-text" };

const COMMANDS = HashMap.fromIterable<string, Command>([
  ["cite", PARENTHETICAL],
  ["Cite", PARENTHETICAL],
  ["parencite", PARENTHETICAL],
  ["Parencite", PARENTHETICAL],
  ["autocite", PARENTHETICAL],
  ["Autocite", PARENTHETICAL],
  ["footcite", PARENTHETICAL],
  ["textcite", NARRATIVE],
  ["Textcite", NARRATIVE],
  ["citet", NARRATIVE],
  ["Citet", NARRATIVE],
  ["citep", NATBIB],
  ["Citep", NATBIB],
]);

const space = Token.takeWhile(" \t\r\n");

/** `\cite` or `\cite*`: the way it cites. */
const command = Parser.map(
  Parser.seq(
    Token.literal("\\"),
    Parser.filterMap(
      Token.takeWhile([Token.range("a", "z"), Token.range("A", "Z")], { min: 1 }),
      (name) => HashMap.get(COMMANDS, name),
    ),
    Parser.opt(Token.literal("*")),
    space,
  ),
  ([, modes, star]) => (Option.isSome(star) ? modes.starred : modes.plain),
);

/** An optional argument: to the first `]` outside braces. */
const note = Parser.terminated(
  Parser.delimited(
    Token.literal("["),
    Parser.taken(
      Parser.repeat(
        Parser.alt(
          Token.takeTill("\\{]", { min: 1 }),
          Parser.seq(Token.literal("\\"), Token.any),
          braced,
        ),
      ),
    ),
    Token.literal("]"),
  ),
  space,
);

const keys = Parser.map(
  Parser.delimited(Token.literal("{"), Token.takeTill("{}"), Token.literal("}")),
  (text) => Array.filter(Array.map(text.split(","), String.trim), String.isNonEmpty),
);

/** One citation as written: a single note comes after the cite, and two go around it. */
interface Written {
  readonly mode: CiteMode;
  readonly prenote: string;
  readonly postnote: string;
  readonly keys: readonly string[];
  readonly start: number;
  readonly end: number;
}

const textOf = (value: Option.Option<string>): string => Option.getOrElse(value, () => "");

const written = Parser.map(
  Parser.withSpan(Parser.seq(command, Parser.opt(note), Parser.opt(note), keys)),
  ([[mode, first, second, ids], { start, end }]): Written => {
    return {
      mode,
      prenote: Option.isSome(second) ? textOf(first) : "",
      postnote: textOf(Option.orElse(second, () => first)),
      keys: ids,
      start,
      end,
    };
  },
);

/** A command whose arguments are broken: the offset it starts at. Reading stops there. */
const broken = Parser.map(
  Parser.withSpan(Parser.seq(command, Token.oneOf("[{"), Token.rest)),
  ([, { start }]) => start,
);

/** A comment, an escaped character, a command that cites nothing, or any other text. */
const other = Parser.alt(
  Token.takeTill("\\%", { min: 1 }),
  Parser.seq(Token.literal("%"), Token.takeTill("\r\n")),
  Parser.seq(Token.literal("\\"), Token.any),
  Token.any,
);

type Found = Option.Option<Result.Result<Written, number>>;

const reader = Compiler.closure(
  Parser.fold(
    Parser.alt(
      Parser.map(written, (found): Found => Option.some(Result.succeed(found))),
      Parser.map(broken, (start): Found => Option.some(Result.fail(start))),
      Parser.map(other, (): Found => Option.none()),
    ),
    {
      init: (): Array<Result.Result<Written, number>> => [],
      f: (all, found) => {
        if (Option.isSome(found)) all.push(found.value);
        return all;
      },
    },
  ),
);

/** The note after a cite. BibLaTeX prints a comma before it, so one that is no locator gets its own. */
const postnoteOf = (source: string): Pinpoint => {
  const pinpoint = splitLocator(decodeLatex(source));
  return pinpoint.locator === undefined &&
    pinpoint.suffix !== undefined &&
    /^[\p{L}\p{N}]/u.test(pinpoint.suffix)
    ? { suffix: `, ${pinpoint.suffix}` }
    : pinpoint;
};

/** The notes go before the first cite and after the last. */
const occurrenceOf = (found: Written): CitationOccurrence => {
  const last = found.keys.length - 1;
  return {
    cluster: {
      cites: Array.map(found.keys, (id, index) =>
        citeWith(
          id,
          found.mode,
          index === 0 ? decodeLatex(found.prenote) : "",
          index === last ? postnoteOf(found.postnote) : {},
        ),
      ),
    },
    span: { start: found.start, end: found.end },
  };
};

/**
 * Every citation of a LaTeX text, in order, or the offset of the first
 * citation command whose arguments are broken.
 *
 * @since 0.5.0
 */
export function readLatex(text: string): Result.Result<ReadonlyArray<CitationOccurrence>, number> {
  // A `fold` with no minimum always succeeds.
  const found = Parser.parsePeek(reader, text);
  const [all, offsets] = Array.separate(Result.isSuccess(found) ? found.success[1] : []);
  return Option.match(Array.head(offsets), {
    onNone: () =>
      Result.succeed(
        Array.map(
          Array.filter(all, (one) => Array.isReadonlyArrayNonEmpty(one.keys)),
          occurrenceOf,
        ),
      ),
    onSome: Result.fail,
  });
}
