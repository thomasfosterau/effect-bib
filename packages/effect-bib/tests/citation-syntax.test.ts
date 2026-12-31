import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect } from "vite-plus/test";
import { CitationSyntax } from "@thomasfosterau/effect-bib";
import { MAX_INPUT_LENGTH } from "@thomasfosterau/effect-bib/Parse";
import { fromCslJson } from "@thomasfosterau/effect-bib/Record";
import { apaStyle, type Cite, renderCitations } from "@thomasfosterau/effect-bib/Render";
import { failingSeeds } from "./fuzz.ts";

type Found = readonly [source: string, cites: readonly Cite[]];

/** Each citation as its source text, cut out by its span, and its cites; `failed` when unread. */
const found =
  (read: typeof CitationSyntax.pandoc) =>
  (text: string): readonly Found[] =>
    Result.match(read(text), {
      onFailure: ({ reason }) => [[`failed: ${reason}`, []]],
      onSuccess: Array.map(({ cluster, span }): Found => [
        text.slice(span.start, span.end),
        cluster.cites,
      ]),
    });

const pandoc = found(CitationSyntax.pandoc);
const latex = found(CitationSyntax.latex);

const page = (locator: string) => ({ label: "page", locator }) as const;

describe("CitationSyntax.pandoc", () => {
  // The examples of the manual's "Citation syntax" section.
  it.each<readonly [string, readonly Found[]]>([
    [
      "Blah blah [@doe99; @smith2000; @smith2004].",
      [
        [
          "[@doe99; @smith2000; @smith2004]",
          [{ id: "doe99" }, { id: "smith2000" }, { id: "smith2004" }],
        ],
      ],
    ],
    ["@Foo_bar.baz.", [["@Foo_bar.baz", [{ id: "Foo_bar.baz", mode: "author-in-text" }]]]],
    ["@{Foo_bar.baz.}", [["@{Foo_bar.baz.}", [{ id: "Foo_bar.baz.", mode: "author-in-text" }]]]],
    ["@Foo_bar--baz", [["@Foo_bar", [{ id: "Foo_bar", mode: "author-in-text" }]]]],
    [
      "[@{https://example.com/bib?name=foobar&date=2000}, p.  33]",
      [
        [
          "[@{https://example.com/bib?name=foobar&date=2000}, p.  33]",
          [{ id: "https://example.com/bib?name=foobar&date=2000", ...page("33") }],
        ],
      ],
    ],
    [
      "Blah blah [see @doe99, pp. 33-35 and *passim*; @smith04, chap. 1].",
      [
        [
          "[see @doe99, pp. 33-35 and *passim*; @smith04, chap. 1]",
          [
            { id: "doe99", prefix: "see", ...page("33-35"), suffix: "and *passim*" },
            { id: "smith04", label: "chapter", locator: "1" },
          ],
        ],
      ],
    ],
    [
      "[@smith{ii, A, D-Z}, with a suffix]",
      [
        [
          "[@smith{ii, A, D-Z}, with a suffix]",
          [{ id: "smith", ...page("ii, A, D-Z"), suffix: ", with a suffix" }],
        ],
      ],
    ],
    [
      "[@smith, {pp. iv, vi-xi, (xv)-(xvii)} with suffix here]",
      [
        [
          "[@smith, {pp. iv, vi-xi, (xv)-(xvii)} with suffix here]",
          [{ id: "smith", ...page("iv, vi-xi, (xv)-(xvii)"), suffix: "with suffix here" }],
        ],
      ],
    ],
    [
      "[@smith{}, 99 years later]",
      [["[@smith{}, 99 years later]", [{ id: "smith", suffix: ", 99 years later" }]]],
    ],
    [
      "Smith says blah [-@smith04].",
      [["[-@smith04]", [{ id: "smith04", mode: "suppress-author" }]]],
    ],
    ["@smith04 says blah.", [["@smith04", [{ id: "smith04", mode: "author-in-text" }]]]],
    [
      "@smith04 [p. 33] says blah.",
      [["@smith04 [p. 33]", [{ id: "smith04", mode: "author-in-text", ...page("33") }]]],
    ],
  ])("reads the manual's %j", (text, expected) => {
    expect(pandoc(text)).toEqual(expected);
  });

  it.each([
    "write to jane.doe@example.org",
    "[jane@example.org, p. 3]",
    "a_@b and é@b",
    String.raw`\@doe99 and [\@doe99]`,
    "@ doe99, @, @{}, @{a b}, @{open",
    "[p. 33]",
  ])("finds no citation in %j", (text) => {
    expect(pandoc(text)).toEqual([]);
  });

  it.each<readonly [string, readonly string[]]>([
    ["[see @a; and more]", ["@a"]],
    ["[a note [@a] and @b; c]", ["[@a]", "@b"]],
    ["[@a", ["@a"]],
    ["] [@a] ]", ["[@a]"]],
    ["[see {this @a; @b]", ["@a", "@b"]],
    ["[@a, {p. [3]; 4}; @b]", ["[@a, {p. [3]; 4}; @b]"]],
    ["dashes--@a and (@b)", ["@a", "@b"]],
    ["@a [text](url) and @b [text][ref]", ["@a", "@b"]],
    ["@a [@b]", ["@a", "[@b]"]],
    ["@a\n[p. 3], @b\n\n[p. 3]", ["@a\n[p. 3]", "@b"]],
    ["@a [p. 3; @b]", ["@a [p. 3; @b]"]],
    ["@a [p. 3; b]", ["@a"]],
    ["\u{1D4B3} [@a]", ["[@a]"]],
  ])("finds the citations of %j", (text, expected) => {
    expect(pandoc(text).map(([source]) => source)).toEqual(expected);
  });

  it("reads the items after an in-text citation's locator as cites of their own", () => {
    expect(pandoc("@a [p. 3; see -@b]")).toEqual([
      [
        "@a [p. 3; see -@b]",
        [
          { id: "a", mode: "author-in-text", ...page("3") },
          { id: "b", mode: "suppress-author", prefix: "see" },
        ],
      ],
    ]);
  });
});

describe("locators", () => {
  it.each<readonly [string, Omit<Cite, "id">]>([
    ["33", page("33")],
    ["33, 35-37, and nowhere else", { ...page("33, 35-37"), suffix: ", and nowhere else" }],
    ["pp. 33 – 35", page("33 – 35")],
    ["p.3", page("3")],
    ["pp. 33ff.", page("33ff.")],
    ["p. 33.", { ...page("33"), suffix: "." }],
    ["p. xvii", page("xvii")],
    ["p. 3 I think", { ...page("3"), suffix: "I think" }],
    ["Chapters 3 & 4", { label: "chapter", locator: "3 & 4" }],
    ["vol. 2:14", { label: "volume", locator: "2:14" }],
    ["§§ 1.2(a)", { label: "section", locator: "1.2(a)" }],
    ["v. 3", { label: "verse", locator: "3" }],
    ["sub verbo 3", { label: "sub-verbo", locator: "3" }],
    ["party 3", { suffix: ", party 3" }],
    ["n.d.", { suffix: ", n.d." }],
    ["xvii", { suffix: ", xvii" }],
    ["chap. one", { suffix: ", chap. one" }],
    ["{s.v. frog}", { label: "sub-verbo", locator: "frog" }],
    ["{p.}", page("p.")],
  ])("splits %j", (text, expected) => {
    expect(pandoc(`[@a, ${text}]`)).toEqual([[`[@a, ${text}]`, [{ id: "a", ...expected }]]]);
  });

  it("renders back to what was written", () => {
    const work = fromCslJson({
      type: "book",
      title: "Frogs",
      author: [{ family: "Doe", given: "J." }],
      issued: { "date-parts": [[1999]] },
    });
    const text = "[see @a, pp. 33-35, for a review] @a [chap. 2]";
    const clusters = pandoc(text).map(([, cites]) => ({ cites }));
    const { citations } = renderCitations(clusters, [["a", work]], { style: apaStyle });
    expect(citations.map((citation) => citation.text)).toEqual([
      "(see Doe, 1999, pp. 33-35, for a review)",
      "Doe (1999, chap. 2)",
    ]);
  });
});

describe("CitationSyntax.latex", () => {
  it.each<readonly [string, readonly Cite[]]>([
    [String.raw`\cite{a}`, [{ id: "a" }]],
    [String.raw`\parencite[33]{a}`, [{ id: "a", ...page("33") }]],
    [String.raw`\autocite[see][]{a}`, [{ id: "a", prefix: "see" }]],
    [
      String.raw`\footcite[see][chap.~3, for more]{a}`,
      [{ id: "a", prefix: "see", label: "chapter", locator: "3", suffix: ", for more" }],
    ],
    [
      String.raw`\parencite[see][33--35]{a, b,,c}`,
      [{ id: "a", prefix: "see" }, { id: "b" }, { id: "c", ...page("33–35") }],
    ],
    [
      String.raw`\textcite[33]{a,b}`,
      [
        { id: "a", mode: "author-in-text" },
        { id: "b", mode: "author-in-text", ...page("33") },
      ],
    ],
    [String.raw`\citet{a}`, [{ id: "a", mode: "author-in-text" }]],
    [String.raw`\citep*{a}`, [{ id: "a" }]],
    [String.raw`\parencite*{a}`, [{ id: "a", mode: "suppress-author" }]],
    ["\\Textcite\n  [33]\n  {a}", [{ id: "a", mode: "author-in-text", ...page("33") }]],
    [String.raw`\cite[for a \emph{review}]{a}`, [{ id: "a", suffix: ", for a review" }]],
    [String.raw`\cite[{p. [3]}]{a}`, [{ id: "a", ...page("[3]") }]],
    [String.raw`\cite[a \] b]{a}`, [{ id: "a", suffix: ", a ] b" }]],
  ])("reads %j", (text, expected) => {
    expect(latex(`x ${text} y`)).toEqual([[text, expected]]);
  });

  it.each([
    String.raw`\citeauthor{a} \cites{a}{b} \cite`,
    "% \\cite{a}\n",
    String.raw`\\cite{a}`,
    String.raw`\newcommand{\cite}[1]{x}`,
    String.raw`\cite{}`,
  ])("finds no citation in %j", (text) => {
    expect(latex(text)).toEqual([]);
  });

  it("reads on after a comment and an escaped percent sign", () => {
    expect(latex("% \\cite{a}\n5\\% \\cite{b}").map(([source]) => source)).toEqual(["\\cite{b}"]);
  });

  it.each([String.raw`\cite{b`, String.raw`\cite[3{b}`, String.raw`\cite[3] b`])(
    "points at the broken command in %j",
    (text) => {
      expect(CitationSyntax.latex(String.raw`\cite{a} ${text}`)).toEqual(
        Result.fail(new CitationSyntax.CitationSyntaxError({ reason: "malformed", offset: 9 })),
      );
    },
  );
});

describe("untrusted text", () => {
  const readers = [CitationSyntax.pandoc, CitationSyntax.latex] as const;

  it("refuses a text over the cap", () => {
    const text = " ".repeat(MAX_INPUT_LENGTH + 1);
    expect(readers.map((read) => Result.isFailure(read(text)))).toEqual([true, true]);
  });

  /** Citations come in order, apart, and inside the text. */
  const inOrder = (text: string) =>
    readers.every((read) =>
      Result.match(read(text), {
        onFailure: ({ offset }) => offset < text.length,
        onSuccess: (all) =>
          all.reduce(
            (end, { cluster, span }) =>
              span.start >= end &&
              span.end > span.start &&
              Array.isReadonlyArrayNonEmpty(cluster.cites)
                ? span.end
                : Number.POSITIVE_INFINITY,
            0,
          ) <= text.length,
      }),
    );

  it.prop("reads any text", [Schema.String], ([text]) => inOrder(text), {
    arbitrary: { runs: 200, size: 40, seed: 249 },
  });

  it.effect("reads mutated citations", () =>
    Effect.gen(function* () {
      const seeds = yield* failingSeeds(
        [
          "[see @doe99, pp. 33-35 and *x*; -@{a{b}c}{ii, (A)}] @a [p. 3; @b] \\@c d@e.f\n",
          "\\parencite*[see][33--35]{a, b} % \\cite{\n\\textcite [{p. [3]}] {c} \\% \\citet{d}\n",
        ],
        (text) => Effect.succeed(inOrder(text)),
      );
      expect(seeds).toEqual([]);
    }),
  );
});
