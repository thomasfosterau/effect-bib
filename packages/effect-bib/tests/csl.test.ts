/**
 * Unit tests for the `./Csl` entry: CSL 1.0.2 style parsing
 * (`CslStyle.fromXml`), CSL locale loading (`CslLocale.fromXml`) with the
 * fallback chain, and the evaluator wired to the `CitationStyle` contract.
 *
 * The style / locale XML fixtures are original minimal examples written for
 * these tests: the upstream CSL styles and locales repositories are CC BY-SA
 * 3.0, so nothing is vendored from them.
 *
 * @module tests/unit/csl
 */

import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import { assert, describe } from "vite-plus/test";
import type { BiblioRecord } from "@thomasfosterau/effect-bib/Record";
import { fromCslJson } from "@thomasfosterau/effect-bib/Record";
import {
  bibliographyToText,
  renderBibliography,
  renderReference,
  renderReferenceRich,
  toHtml,
} from "@thomasfosterau/effect-bib/Render";
import {
  CslLocale,
  CslStyle,
  CslTextCase,
  CslXmlError,
  enCslLocale,
  styleAstOf,
} from "@thomasfosterau/effect-bib/Csl";
import { readXmlRoot } from "../src/csl/xml.ts";

// ── Fixtures (original, minimal; upstream CSL repos are CC BY-SA 3.0) ─────

const DE_AT_LOCALE = `<locale xmlns="http://purl.org/net/xbiblio/csl" version="1.0" xml:lang="de-AT" punctuation-in-quote="false">
  <terms>
    <term name="et-al"><single>u. a.</single></term>
    <term name="editor" form="short"><single>Hg.</single><multiple>Hgg.</multiple></term>
  </terms>
  <date form="numeric">
    <date-part name="year"/>
    <date-part name="month" form="numeric-leading-zero"/>
    <date-part name="day" form="numeric-leading-zero"/>
  </date>
</locale>`;

const DE_DE_LOCALE = `<locale xmlns="http://purl.org/net/xbiblio/csl" version="1.0" xml:lang="de-DE">
  <terms>
    <term name="et-al"><single>et al.</single></term>
    <term name="page" form="short"><single>S.</single><multiple>Ss.</multiple></term>
    <term name="editor"><single>Herausgeber</single><multiple>Herausgeber</multiple></term>
  </terms>
</locale>`;

/** A representative author-date style exercising the Phase-1 node set. */
const DEMO_STYLE = `<style xmlns="http://purl.org/net/xbiblio/csl" version="1.0" class="in-text" default-locale="en-US">
  <info id="demo" updated="2024-01-01">
    <title>Demo Style</title>
    <summary>Original test fixture</summary>
    <category citation-format="author-date"/>
    <link href="https://example.org/parent" rel="independent-parent"/>
  </info>
  <macro name="author">
    <names variable="author">
      <name name-as-sort-order="first" initialize-with=". " and="symbol" delimiter-precedes-last="contextual" sort-separator=", "/>
      <et-al term="et-al"/>
    </names>
  </macro>
  <citation>
    <sort><key variable="author"/><key variable="issued" sort="descending"/></sort>
    <layout delimiter="; " prefix="(" suffix=")">
      <group delimiter=" ">
        <text macro="author"/>
        <date variable="issued"/>
      </group>
    </layout>
  </citation>
  <bibliography>
    <sort>
      <key macro="author"/>
      <key variable="issued"/>
      <key variable="title"/>
    </sort>
    <layout delimiter=". ">
      <group delimiter=" ">
        <text macro="author"/>
        <date variable="issued" prefix="(" suffix=")"/>
      </group>
      <choose>
        <if type="article-journal">
          <group delimiter=". ">
            <text variable="title" text-case="sentence"/>
            <group delimiter=", ">
              <text variable="container-title"/>
              <text variable="volume"/>
              <label variable="page" form="short"/>
            </group>
          </group>
        </if>
        <else>
          <group delimiter=". ">
            <text variable="title"/>
            <text variable="publisher"/>
          </group>
        </else>
      </choose>
    </layout>
  </bibliography>
</style>`;

/** Wraps `inner` in a minimal bibliography layout. */
const styleWithLayout = (inner: string, extra = "") =>
  `<style xmlns="http://purl.org/net/xbiblio/csl" version="1.0">
    <info id="t" title="T"><category citation-format="author-date"/></info>
    ${extra}
    <bibliography><layout delimiter="|">${inner}</layout></bibliography>
  </style>`;

/** A `<names>` style over `variable` with the given `name` attributes. */
const namesStyleXml = (nameAttrs = "", extra = "", variable = "author") =>
  styleWithLayout(`<names variable="${variable}"><name ${nameAttrs}/>${extra}</names>`);

// ── Helpers ───────────────────────────────────────────────────────────────

const ref = (style: CslStyle, record: BiblioRecord) =>
  renderReference(record, { style: style.citationStyle });

const ARTICLE = fromCslJson({
  type: "article-journal",
  title: "A study of things",
  author: [{ family: "Ray", given: "Oakley" }],
  "container-title": "Nature",
  volume: "431",
  page: "231-232",
  issued: { "date-parts": [[2004]] },
});

const BOOK = fromCslJson({
  type: "book",
  title: "Sapiens",
  author: [{ family: "Harari", given: "Yuval Noah" }],
  publisher: "Harper",
  issued: { "date-parts": [[2015]] },
});

const FOUR_AUTHORS = fromCslJson({
  type: "book",
  title: "T",
  author: [
    { family: "Ray", given: "Oakley" },
    { family: "Smith", given: "Ann B." },
    { family: "Doe", given: "John" },
    { family: "Roe", given: "Richard" },
  ],
});

// ── Locale parsing ────────────────────────────────────────────────────────

describe("CslLocale.fromXml", () => {
  it.effect("parses id, punctuation-in-quote, terms and date formats", () =>
    Effect.map(CslLocale.fromXml(DE_AT_LOCALE), (locale) => {
      assert.strictEqual(locale.id, "de-AT");
      assert.strictEqual(locale.punctuationInQuote, false);
      assert.strictEqual(Option.getOrNull(CslLocale.term(locale, "et-al")), "u. a.");
      assert.strictEqual(
        Option.getOrNull(CslLocale.term(locale, "editor", { form: "short" })),
        "Hg.",
      );
      assert.strictEqual(
        Option.getOrNull(CslLocale.term(locale, "editor", { form: "short", plural: "multiple" })),
        "Hgg.",
      );
      assert.ok(Option.isNone(CslLocale.term(locale, "no-such-term")));
      // A missing form falls back to the other one.
      assert.strictEqual(
        Option.getOrNull(CslLocale.term(locale, "editor", { form: "long" })),
        "Hg.",
      );
      assert.strictEqual(locale.dateFormats.length, 1);
      assert.strictEqual(locale.dateFormats[0]?.form, "numeric");
      assert.deepStrictEqual(
        locale.dateFormats[0]?.dateParts.map((part) => part.name),
        ["year", "month", "day"],
      );
    }),
  );

  it("reads the built-in en-US terms", () => {
    assert.strictEqual(Option.getOrNull(CslLocale.term(enCslLocale, "et-al")), "et al.");
    assert.strictEqual(
      Option.getOrNull(CslLocale.term(enCslLocale, "page", { form: "short", plural: "multiple" })),
      "pp.",
    );
    assert.strictEqual(
      Option.getOrNull(CslLocale.term(enCslLocale, "month-03", { form: "long" })),
      "March",
    );
    assert.strictEqual(
      Option.getOrNull(CslLocale.term(enCslLocale, "month-03", { form: "short" })),
      "Mar",
    );
    assert.strictEqual(enCslLocale.punctuationInQuote, true);
  });

  it.effect("fails with a typed error on malformed XML, a wrong root, or an over-cap input", () =>
    Effect.gen(function* () {
      const malformed = yield* Effect.flip(CslLocale.fromXml("<locale"));
      assert.ok(malformed instanceof CslXmlError);
      assert.strictEqual(malformed.reason, "not-well-formed");
      const wrongRoot = yield* Effect.flip(CslStyle.fromXml('<locale xml:lang="en-US"/>'));
      assert.ok(wrongRoot instanceof CslXmlError);
      assert.strictEqual(wrongRoot.reason, "wrong-root");
      const tooLarge = yield* Effect.flip(
        CslStyle.fromXml(`<style>${" ".repeat(8_000_001)}</style>`),
      );
      assert.ok(tooLarge instanceof CslXmlError);
      assert.strictEqual(tooLarge.reason, "too-large");
    }),
  );
});

describe("CslLocale fallback chain", () => {
  it("builds the chain de-AT -> de -> en-US", () => {
    assert.deepStrictEqual(CslLocale.fallbackChain("de-AT"), ["de-AT", "de", "en-US"]);
    assert.deepStrictEqual(CslLocale.fallbackChain("en-US"), ["en-US", "en"]);
    assert.deepStrictEqual(CslLocale.fallbackChain("zh-Hant-TW"), [
      "zh-Hant-TW",
      "zh-Hant",
      "zh",
      "en-US",
    ]);
  });

  it.effect("resolves de-AT through de-DE to en-US, merging inherited terms", () =>
    Effect.gen(function* () {
      const deAT = yield* CslLocale.fromXml(DE_AT_LOCALE);
      const deDE = yield* CslLocale.fromXml(DE_DE_LOCALE);
      const resolved = CslLocale.resolve("de-AT", [deAT, deDE, enCslLocale]);
      assert.ok(Option.isSome(resolved));
      if (Option.isSome(resolved)) {
        // de-AT's own term wins.
        assert.strictEqual(Option.getOrNull(CslLocale.term(resolved.value, "et-al")), "u. a.");
        // de-DE fills in what de-AT lacks.
        assert.strictEqual(
          Option.getOrNull(CslLocale.term(resolved.value, "page", { form: "short" })),
          "S.",
        );
        assert.strictEqual(
          Option.getOrNull(CslLocale.term(resolved.value, "editor")),
          "Herausgeber",
        );
        // en-US fills in the rest.
        assert.strictEqual(Option.getOrNull(CslLocale.term(resolved.value, "and")), "and");
        assert.strictEqual(resolved.value.punctuationInQuote, false);
      }
    }),
  );

  it.effect(
    "resolves a bare language to an available regional locale, and none when the chain is empty",
    () =>
      Effect.gen(function* () {
        const deDE = yield* CslLocale.fromXml(DE_DE_LOCALE);
        const resolved = CslLocale.resolve("de-CH", [deDE, enCslLocale]);
        assert.ok(Option.isSome(resolved));
        if (Option.isSome(resolved)) {
          assert.strictEqual(resolved.value.id, "de-DE");
          assert.strictEqual(Option.getOrNull(CslLocale.term(resolved.value, "et-al")), "et al.");
        }
        assert.ok(Option.isNone(CslLocale.resolve("fr-FR", [])));
      }),
  );
});

// ── Style parsing ───────────────────────────────────────────────────────

describe("CslStyle.fromXml parsing", () => {
  it.effect("parses info, macros, citation and bibliography sections into the AST", () =>
    Effect.map(CslStyle.fromXml(DEMO_STYLE), (style) => {
      assert.strictEqual(style.info.id, "demo");
      assert.strictEqual(style.info.title, "Demo Style");
      assert.strictEqual(style.info.category, "author-date");
      assert.strictEqual(style.info.updated, "2024-01-01");
      assert.strictEqual(style.info.summary, "Original test fixture");
      assert.strictEqual(style.info.independentParent, "https://example.org/parent");
      assert.ok(HashMap.has(style.ast.macros, "author"));
      const citationKeys = style.ast.citation.sort?.map((key) => [key.variable, key.direction]);
      assert.deepStrictEqual(citationKeys, [
        ["author", "ascending"],
        ["issued", "descending"],
      ]);
      assert.strictEqual(style.ast.bibliography.sort?.length, 3);
      assert.strictEqual(style.ast.bibliography.sort?.[0]?.macro, "author");
      const layout = style.ast.bibliography.layout;
      assert.ok(layout !== undefined);
      assert.deepStrictEqual(
        layout.nodes.map((node) => node._tag),
        ["Group", "Choose"],
      );
      const choose = layout.nodes[1];
      assert.ok(choose?._tag === "Choose");
      if (choose?._tag === "Choose") {
        assert.strictEqual(choose.branches.length, 1);
        assert.deepStrictEqual(choose.branches[0]?.condition.types, ["article-journal"]);
        assert.strictEqual(choose.branches[0]?.condition.match, "all");
        assert.ok(Array.isArray(choose.elseNodes));
      }
      assert.strictEqual(style.citationStyle.id, "demo");
      assert.strictEqual(style.citationStyle.category, "author-date");
    }),
  );

  it.effect("skips unknown elements and defaults missing info", () =>
    Effect.map(
      CslStyle.fromXml(
        `<style><info id="x"/><bibliography><layout><bogus/><text variable="title"/></layout></bibliography></style>`,
      ),
      (style) => {
        assert.strictEqual(style.info.category, "author-date");
        assert.strictEqual(style.info.title, "x");
        assert.strictEqual(style.ast.bibliography.layout?.nodes.length, 1);
      },
    ),
  );

  it.effect("exposes the CslTextCase literal list and styleAstOf rejects a non-style root", () =>
    Effect.map(readXmlRoot("<foo/>", "foo"), (tree) => {
      assert.ok(CslTextCase.includes("sentence"));
      assert.ok(Option.isNone(styleAstOf(tree)));
    }),
  );
});

// ── Reference rendering through the CitationStyle contract ─────────────────

describe("CslStyle rendering", () => {
  it.effect("renders an author-date bibliography entry with macro names, date, choose", () =>
    Effect.map(CslStyle.fromXml(DEMO_STYLE), (style) => {
      assert.strictEqual(ref(style, BOOK), "Harari, Y. N. (2015). Sapiens. Harper");
      assert.strictEqual(
        ref(style, ARTICLE),
        "Ray, O. (2004). A study of things, Nature, 431, pp. 231-232",
      );
    }),
  );

  it.effect("renders rich output, keeping the record's CSL markup", () =>
    Effect.map(CslStyle.fromXml(DEMO_STYLE), (style) => {
      const record = fromCslJson({
        type: "book",
        title: "The <i>Beagle</i> voyage",
        author: [{ family: "Darwin", given: "Charles" }],
        issued: { "date-parts": [[1839]] },
      });
      const html = toHtml(renderReferenceRich(record, { style: style.citationStyle }));
      assert.strictEqual(html, "Darwin, C. (1839). The <i>Beagle</i> voyage");
    }),
  );

  it.effect("sorts the bibliography by the style's sort keys", () =>
    Effect.map(CslStyle.fromXml(DEMO_STYLE), (style) => {
      const bib = renderBibliography([BOOK, ARTICLE], { style: style.citationStyle });
      assert.strictEqual(
        bibliographyToText(bib),
        [
          "Harari, Y. N. (2015). Sapiens. Harper",
          "Ray, O. (2004). A study of things, Nature, 431, pp. 231-232",
        ].join("\n"),
      );
    }),
  );

  it.effect("honours a descending sort key", () =>
    Effect.map(
      CslStyle.fromXml(`
      <style xmlns="http://purl.org/net/xbiblio/csl" version="1.0">
        <info id="t" title="T"><category citation-format="author-date"/></info>
        <bibliography>
          <sort><key variable="issued" sort="descending"/></sort>
          <layout><text variable="title"/></layout>
        </bibliography>
      </style>`),
      (style) => {
        const firstCslJson = fromCslJson({
          type: "book",
          title: "Old",
          issued: { "date-parts": [[2001]] },
        });
        const secondCslJson = fromCslJson({
          type: "book",
          title: "New",
          issued: { "date-parts": [[2010]] },
        });
        const bib = renderBibliography([firstCslJson, secondCslJson], {
          style: style.citationStyle,
        });
        assert.deepStrictEqual(
          bib.entries.map((entry) => entry.text),
          ["New", "Old"],
        );
      },
    ),
  );

  it.effect("falls back to author / year / title when the style has no sort", () =>
    Effect.map(CslStyle.fromXml(styleWithLayout('<text variable="title"/>')), (style) => {
      const firstCslJson = fromCslJson({
        type: "book",
        title: "B",
        author: [{ family: "Zed" }],
        issued: { "date-parts": [[2001]] },
      });
      const secondCslJson = fromCslJson({
        type: "book",
        title: "A",
        author: [{ family: "Ann" }],
        issued: { "date-parts": [[2010]] },
      });
      const bib = renderBibliography([firstCslJson, secondCslJson], { style: style.citationStyle });
      assert.deepStrictEqual(
        bib.entries.map((entry) => entry.text),
        ["A", "B"],
      );
    }),
  );

  it.effect("maps numeric and note categories to the engine's", () =>
    Effect.gen(function* () {
      const numeric = yield* CslStyle.fromXml(`
      <style xmlns="http://purl.org/net/xbiblio/csl" version="1.0">
        <info id="n" title="N"><category citation-format="numeric"/></info>
        <bibliography><layout><text variable="title"/></layout></bibliography>
      </style>`);
      assert.strictEqual(numeric.citationStyle.category, "numeric");
      const bib = renderBibliography([BOOK, ARTICLE], { style: numeric.citationStyle });
      assert.deepStrictEqual(
        bib.entries.map((entry) => Option.getOrNull(entry.label)),
        ["1.", "2."],
      );
      const note = yield* CslStyle.fromXml(`
      <style xmlns="http://purl.org/net/xbiblio/csl" version="1.0">
        <info id="note" title="Note"><category citation-format="note"/></info>
        <bibliography><layout><text variable="title"/></layout></bibliography>
      </style>`);
      assert.strictEqual(note.citationStyle.category, "note");
    }),
  );
});

// ── Name formatting ───────────────────────────────────────────────────────

describe("names", () => {
  it.effect("initialises given names and joins the last two with the and-term / symbol", () =>
    Effect.gen(function* () {
      const style = yield* CslStyle.fromXml(
        namesStyleXml(
          'initialize-with=". " name-as-sort-order="all" sort-separator=", " and="symbol"',
        ),
      );
      assert.strictEqual(ref(style, FOUR_AUTHORS), "Ray, O., Smith, A. B., Doe, J., & Roe, R.");
      const two = fromCslJson({
        type: "book",
        title: "T",
        author: [
          { family: "Ray", given: "Oakley" },
          { family: "Smith", given: "Ann" },
        ],
      });
      const textAnd = yield* CslStyle.fromXml(namesStyleXml('initialize-with=". " and="text"'));
      assert.strictEqual(ref(textAnd, two), "O. Ray, and A. Smith");
    }),
  );

  it.effect("elides with et-al-min / use-first and the et-al term", () =>
    Effect.gen(function* () {
      const one = yield* CslStyle.fromXml(
        namesStyleXml(
          'et-al-min="3" use-first="1" initialize-with=". " name-as-sort-order="first" sort-separator=", "',
          "<et-al/>",
        ),
      );
      assert.strictEqual(ref(one, FOUR_AUTHORS), "Ray, O., et al.");
      const two = yield* CslStyle.fromXml(
        namesStyleXml(
          'et-al-min="3" use-first="2" initialize-with=". " name-as-sort-order="first" sort-separator=", "',
          '<et-al term="et-al"/>',
        ),
      );
      assert.strictEqual(ref(two, FOUR_AUTHORS), "Ray, O., A. B. Smith, et al.");
    }),
  );

  it.effect("supports form=count, form=short, literal names and name-as-sort-order=first", () =>
    Effect.gen(function* () {
      const count = yield* CslStyle.fromXml(namesStyleXml('form="count"'));
      assert.strictEqual(ref(count, FOUR_AUTHORS), "4");
      const short = yield* CslStyle.fromXml(
        namesStyleXml('form="short" name-as-sort-order="first" sort-separator=", "'),
      );
      assert.strictEqual(ref(short, FOUR_AUTHORS), "Ray, Smith, Doe, Roe");
      const literal = fromCslJson({ type: "book", title: "T", author: [{ literal: "UNICEF" }] });
      const plain = yield* CslStyle.fromXml(namesStyleXml());
      assert.strictEqual(ref(plain, literal), "UNICEF");
      const first = yield* CslStyle.fromXml(
        namesStyleXml('name-as-sort-order="first" sort-separator=", " initialize-with=". "'),
      );
      assert.strictEqual(ref(first, FOUR_AUTHORS), "Ray, O., A. B. Smith, J. Doe, R. Roe");
    }),
  );

  it.effect("renders the substitute when the variable is empty", () =>
    Effect.gen(function* () {
      const style = yield* CslStyle.fromXml(
        namesStyleXml("", '<substitute><text value="Anonymous"/></substitute>', "editor"),
      );
      assert.strictEqual(ref(style, BOOK), "Anonymous");
      assert.strictEqual(
        ref(style, fromCslJson({ type: "book", title: "T", editor: [{ family: "Ed" }] })),
        "Ed",
      );
    }),
  );

  it.effect("honours delimiter and delimiter-precedes-last", () =>
    Effect.gen(function* () {
      const two = fromCslJson({
        type: "book",
        title: "T",
        author: [{ family: "Ray" }, { family: "Smith" }],
      });
      const never = yield* CslStyle.fromXml(
        namesStyleXml('delimiter="; " and="symbol" delimiter-precedes-last="never"'),
      );
      assert.strictEqual(ref(never, two), "Ray& Smith");
      const plain = yield* CslStyle.fromXml(namesStyleXml('delimiter="; "'));
      assert.strictEqual(ref(plain, two), "Ray; Smith");
    }),
  );
});

// ── Date and number formatting ────────────────────────────────────────────

describe("date and number formatting", () => {
  it.effect("renders long, short, numeric and literal dates", () =>
    Effect.gen(function* () {
      const dated = fromCslJson({
        type: "book",
        title: "T",
        issued: { "date-parts": [[2004, 3, 5]] },
      });
      assert.strictEqual(
        ref(
          yield* CslStyle.fromXml(styleWithLayout('<date variable="issued" form="long"/>')),
          dated,
        ),
        "March 5, 2004",
      );
      assert.strictEqual(
        ref(
          yield* CslStyle.fromXml(styleWithLayout('<date variable="issued" form="short"/>')),
          dated,
        ),
        "Mar 5, 2004",
      );
      assert.strictEqual(
        ref(
          yield* CslStyle.fromXml(styleWithLayout('<date variable="issued" form="numeric"/>')),
          dated,
        ),
        "03/05/2004",
      );
      const literal = fromCslJson({ type: "book", title: "T", issued: { literal: "Spring 2004" } });
      assert.strictEqual(
        ref(
          yield* CslStyle.fromXml(styleWithLayout('<date variable="issued" form="text"/>')),
          literal,
        ),
        "Spring 2004",
      );
      const circa = fromCslJson({
        type: "book",
        title: "T",
        issued: { "date-parts": [[1900]], circa: true },
      });
      assert.strictEqual(
        ref(yield* CslStyle.fromXml(styleWithLayout('<date variable="issued"/>')), circa),
        "c. 1900",
      );
    }),
  );

  it.effect("honours a date-parts override on the cs:date node", () =>
    Effect.map(
      CslStyle.fromXml(
        styleWithLayout(
          '<date variable="issued"><date-part name="year"/><date-part name="month" form="numeric-leading-zero"/></date>',
        ),
      ),
      (style) => {
        const dated = fromCslJson({
          type: "book",
          title: "T",
          issued: { "date-parts": [[2004, 3, 5]] },
        });
        assert.strictEqual(ref(style, dated), "2004 03");
      },
    ),
  );

  it.effect("renders numbers numeric, ordinal and long-ordinal via locale terms", () =>
    Effect.gen(function* () {
      const record = fromCslJson({ type: "book", title: "T", volume: "3" });
      assert.strictEqual(
        ref(yield* CslStyle.fromXml(styleWithLayout('<number variable="volume"/>')), record),
        "3",
      );
      assert.strictEqual(
        ref(
          yield* CslStyle.fromXml(styleWithLayout('<number variable="volume" form="ordinal"/>')),
          record,
        ),
        "3rd",
      );
      assert.strictEqual(
        ref(
          yield* CslStyle.fromXml(
            styleWithLayout('<number variable="volume" form="long-ordinal"/>'),
          ),
          record,
        ),
        "third",
      );
      const big = fromCslJson({ type: "book", title: "T", volume: "11" });
      assert.strictEqual(
        ref(
          yield* CslStyle.fromXml(styleWithLayout('<number variable="volume" form="ordinal"/>')),
          big,
        ),
        "11th",
      );
    }),
  );
});

// ── Text formatting ─────────────────────────────────────────────────────

describe("text nodes", () => {
  it.effect("renders value, term and macro sources", () =>
    Effect.map(
      CslStyle.fromXml(`<style xmlns="http://purl.org/net/xbiblio/csl" version="1.0">
        <info id="t" title="T"><category citation-format="author-date"/></info>
        <macro name="m"><text value="inner"/></macro>
        <bibliography><layout delimiter="|"><text value="v"/><text term="et-al"/><text macro="m"/></layout></bibliography>
      </style>`),
      (style) => {
        assert.strictEqual(ref(style, BOOK), "v|et al.|inner");
      },
    ),
  );

  it.effect("applies sentence and title case, respecting nocase spans", () =>
    Effect.gen(function* () {
      const record = fromCslJson({
        type: "book",
        title: 'A STUDY OF <span class="nocase">DNA</span> THINGS',
      });
      assert.strictEqual(
        ref(
          yield* CslStyle.fromXml(styleWithLayout('<text variable="title" text-case="sentence"/>')),
          record,
        ),
        "A study of DNA things",
      );
      assert.strictEqual(
        ref(
          yield* CslStyle.fromXml(
            styleWithLayout('<text variable="title" text-case="capitalize-all"/>'),
          ),
          fromCslJson({ type: "book", title: "the lord of the rings" }),
        ),
        "The Lord Of The Rings",
      );
      assert.strictEqual(
        ref(
          yield* CslStyle.fromXml(
            styleWithLayout('<text variable="title" text-case="capitalize-first"/>'),
          ),
          fromCslJson({ type: "book", title: "aBC" }),
        ),
        "ABC",
      );
      assert.strictEqual(
        ref(
          yield* CslStyle.fromXml(styleWithLayout('<text variable="title" text-case="upper"/>')),
          fromCslJson({ type: "book", title: "abc" }),
        ),
        "ABC",
      );
      assert.strictEqual(
        ref(
          yield* CslStyle.fromXml(styleWithLayout('<text variable="title" text-case="lower"/>')),
          fromCslJson({ type: "book", title: "ABC" }),
        ),
        "abc",
      );
    }),
  );

  it.effect(
    "strips periods and wraps in quotes, moving punctuation inside when the locale says so",
    () =>
      Effect.gen(function* () {
        const record = fromCslJson({ type: "book", title: "What, really?" });
        assert.strictEqual(
          ref(
            yield* CslStyle.fromXml(
              styleWithLayout('<text variable="title" strip-periods="true"/>'),
            ),
            fromCslJson({ type: "book", title: "U.S.A." }),
          ),
          "USA",
        );
        const quoted = yield* CslStyle.fromXml(
          styleWithLayout('<text variable="title" quotes="true"/>'),
        );
        assert.strictEqual(ref(quoted, record), "“What, really?”");
        const deLocale = yield* CslLocale.fromXml(DE_AT_LOCALE);
        const deQuoted = yield* CslStyle.fromXml(
          styleWithLayout('<text variable="title" quotes="true"/>'),
          {
            locale: deLocale,
          },
        );
        assert.strictEqual(ref(deQuoted, record), '"What, really?"');
      }),
  );
});

// ── Labels, groups, affixes, choose ────────────────────────────────────────

describe("label, group and choose nodes", () => {
  it.effect("renders labels with the locale term, plural for ranges", () =>
    Effect.gen(function* () {
      const record = fromCslJson({ type: "book", title: "T", page: "12-15" });
      assert.strictEqual(
        ref(
          yield* CslStyle.fromXml(styleWithLayout('<label variable="page" form="short"/>')),
          record,
        ),
        "pp. 12-15",
      );
      assert.strictEqual(
        ref(
          yield* CslStyle.fromXml(
            styleWithLayout('<label variable="page" form="short" plural="never"/>'),
          ),
          record,
        ),
        "p. 12-15",
      );
      assert.strictEqual(
        ref(
          yield* CslStyle.fromXml(styleWithLayout('<label variable="page" form="long"/>')),
          fromCslJson({ type: "book", title: "T", page: "12" }),
        ),
        "page 12",
      );
    }),
  );

  it.effect("suppresses a group whose children all render empty, affixes included", () =>
    Effect.map(
      CslStyle.fromXml(
        styleWithLayout(
          '<group prefix="[" suffix="]"><text variable="note"/></group><text variable="title"/>',
        ),
      ),
      (style) => {
        assert.strictEqual(ref(style, fromCslJson({ type: "book", title: "T" })), "T");
        assert.strictEqual(
          ref(style, fromCslJson({ type: "book", title: "T", note: "n" })),
          "[n]|T",
        );
      },
    ),
  );

  it.effect("joins group children with the delimiter, a child's own delimiter winning", () =>
    Effect.map(
      CslStyle.fromXml(
        styleWithLayout(
          '<group delimiter=", "><text variable="title"/><text variable="volume" delimiter="; "/></group>',
        ),
      ),
      (style) => {
        assert.strictEqual(
          ref(style, fromCslJson({ type: "book", title: "T", volume: "2" })),
          "T; 2",
        );
      },
    ),
  );

  it.effect("applies prefix / suffix affixes only when the node renders content", () =>
    Effect.map(
      CslStyle.fromXml(
        styleWithLayout(
          '<text variable="note" prefix="(" suffix=")"/><text variable="title" prefix="[" suffix="]"/>',
        ),
      ),
      (style) => {
        assert.strictEqual(
          ref(style, fromCslJson({ type: "book", title: "T", note: "n" })),
          "(n)|[T]",
        );
        assert.strictEqual(ref(style, fromCslJson({ type: "book", title: "T" })), "[T]");
      },
    ),
  );

  it.effect("evaluates choose conditions: type, variable, is-numeric, match and else", () =>
    Effect.gen(function* () {
      const chooser = (condition: string, elseBranch = '<else><text value="other"/></else>') =>
        styleWithLayout(`<choose><if ${condition}><text value="yes"/></if>${elseBranch}</choose>`);
      assert.strictEqual(ref(yield* CslStyle.fromXml(chooser('type="book"')), BOOK), "yes");
      assert.strictEqual(ref(yield* CslStyle.fromXml(chooser('type="book"')), ARTICLE), "other");
      assert.strictEqual(
        ref(yield* CslStyle.fromXml(chooser('type="book article-journal" match="any"')), ARTICLE),
        "yes",
      );
      assert.strictEqual(
        ref(yield* CslStyle.fromXml(chooser('type="book article-journal" match="none"')), BOOK),
        "other",
      );
      assert.strictEqual(
        ref(yield* CslStyle.fromXml(chooser('variable="container-title"')), ARTICLE),
        "yes",
      );
      assert.strictEqual(
        ref(yield* CslStyle.fromXml(chooser('is-numeric="volume"')), ARTICLE),
        "yes",
      );
      assert.strictEqual(
        ref(yield* CslStyle.fromXml(chooser('is-numeric="title"')), ARTICLE),
        "other",
      );
      const noElse = yield* CslStyle.fromXml(
        styleWithLayout('<choose><if type="book"><text value="yes"/></if></choose>'),
      );
      assert.strictEqual(ref(noElse, ARTICLE), "");
    }),
  );
});

// ── Edge branches ─────────────────────────────────────────────────────────

/** A minimal locale with only a page term: no et-al, and, ordinal or month terms. */
const MIN_LOCALE = `<locale xmlns="http://purl.org/net/xbiblio/csl" version="1.0" xml:lang="xx">
  <terms><term name="page" form="short"><single>p.</single></term></terms>
</locale>`;

describe("edge branches", () => {
  it.effect("parses a style with no info, and renders a style with no bibliography as empty", () =>
    Effect.gen(function* () {
      const noInfo = yield* CslStyle.fromXml(
        `<style><info><title>X</title></info><bibliography><layout><text variable="title"/></layout></bibliography></style>`,
      );
      assert.strictEqual(noInfo.info.id, "");
      assert.strictEqual(noInfo.info.title, "X");
      assert.strictEqual(noInfo.citationStyle.id, "csl-style");
      assert.strictEqual(ref(noInfo, fromCslJson({ type: "book", title: "T" })), "T");
      const noInfoAtAll = yield* CslStyle.fromXml(
        `<style><bibliography><layout><text variable="title"/></layout></bibliography></style>`,
      );
      assert.strictEqual(noInfoAtAll.info.id, "");
      assert.strictEqual(noInfoAtAll.info.title, "");
      const citationOnly = yield* CslStyle.fromXml(
        `<style><info id="c" title="C"><category citation-format="author-date"/></info>
        <citation><layout><text variable="title"/></layout></citation></style>`,
      );
      assert.strictEqual(ref(citationOnly, fromCslJson({ type: "book", title: "T" })), "");
    }),
  );

  it.effect("parses a names node with no name child, and a group with no delimiter", () =>
    Effect.gen(function* () {
      const noName = yield* CslStyle.fromXml(styleWithLayout('<names variable="author"/>'));
      assert.strictEqual(
        ref(noName, fromCslJson({ type: "book", title: "T", author: [{ family: "Ray" }] })),
        "Ray",
      );
      const group = yield* CslStyle.fromXml(
        styleWithLayout('<group><text variable="title"/><text variable="volume"/></group>'),
      );
      assert.strictEqual(ref(group, fromCslJson({ type: "book", title: "T", volume: "2" })), "T2");
    }),
  );

  it.effect("falls back when the locale lacks the ordinal / month / et-al / and terms", () =>
    Effect.gen(function* () {
      const min = yield* CslLocale.fromXml(MIN_LOCALE);
      const withMin = (inner: string) => CslStyle.fromXml(styleWithLayout(inner), { locale: min });
      const big = fromCslJson({ type: "book", title: "T", volume: "11" });
      assert.strictEqual(
        ref(yield* withMin('<number variable="volume" form="ordinal"/>'), big),
        "11",
      );
      const dated = fromCslJson({
        type: "book",
        title: "T",
        issued: { "date-parts": [[2004, 3, 5]] },
      });
      assert.strictEqual(
        ref(yield* withMin('<date variable="issued" form="long"/>'), dated),
        "3 5, 2004",
      );
      assert.strictEqual(
        ref(yield* withMin('<date variable="issued" form="short"/>'), dated),
        "3 5, 2004",
      );
      const three = fromCslJson({
        type: "book",
        title: "T",
        author: [{ family: "A" }, { family: "B" }, { family: "C" }],
      });
      assert.strictEqual(
        ref(
          yield* withMin(
            '<names variable="author"><name et-al-min="3" use-first="1"/><et-al/></names>',
          ),
          three,
        ),
        "A, et al.",
      );
      const two = fromCslJson({
        type: "book",
        title: "T",
        author: [{ family: "A" }, { family: "B" }],
      });
      assert.strictEqual(
        ref(yield* withMin('<names variable="author"><name and="text"/></names>'), two),
        "A, & B",
      );
    }),
  );

  it.effect("renders an empty date, a term-less label, and an else branch that renders empty", () =>
    Effect.gen(function* () {
      const emptyDate = yield* CslStyle.fromXml(styleWithLayout('<date variable="issued"/>'));
      assert.strictEqual(
        ref(emptyDate, fromCslJson({ type: "book", title: "T", issued: { season: "spring" } })),
        "",
      );
      const monthNoForm = yield* CslStyle.fromXml(
        styleWithLayout(
          '<date variable="issued"><date-part name="month"/><date-part name="year"/></date>',
        ),
      );
      assert.strictEqual(
        ref(
          monthNoForm,
          fromCslJson({ type: "book", title: "T", issued: { "date-parts": [[2004, 3]] } }),
        ),
        "March 2004",
      );
      const label = yield* CslStyle.fromXml(styleWithLayout('<label variable="publisher"/>'));
      assert.strictEqual(
        ref(label, fromCslJson({ type: "book", title: "T", publisher: "Harper" })),
        "Harper",
      );
      const chooser = yield* CslStyle.fromXml(
        styleWithLayout(
          '<choose><if type="book"><text value="y"/></if><else><text variable="note"/></else></choose>',
        ),
      );
      assert.strictEqual(ref(chooser, ARTICLE), "");
    }),
  );

  it.effect(
    "covers sort-key fallbacks: unknown macro, literal-only date, bare record default sort",
    () =>
      Effect.gen(function* () {
        const macroKey = yield* CslStyle.fromXml(`
      <style xmlns="http://purl.org/net/xbiblio/csl" version="1.0">
        <info id="t" title="T"><category citation-format="author-date"/></info>
        <bibliography>
          <sort><key macro="missing"/><key variable="issued"/><key variable="title"/></sort>
          <layout><text variable="title"/></layout>
        </bibliography>
      </style>`);
        const literalDated = fromCslJson({ type: "book", title: "B", issued: { literal: "n.d." } });
        const bib = renderBibliography([literalDated, BOOK], { style: macroKey.citationStyle });
        assert.deepStrictEqual(
          bib.entries.map((entry) => entry.text),
          ["B", "Sapiens"],
        );
        const noSort = yield* CslStyle.fromXml(styleWithLayout('<text variable="title"/>'));
        const bare = fromCslJson({ type: "book" });
        const bareBib = renderBibliography([bare], { style: noSort.citationStyle });
        assert.strictEqual(bareBib.entries[0]?.text, "");
      }),
  );

  it.effect(
    "parses locale quirks: no terms wrapper, nameless term, two forms of one term, no xml:lang",
    () =>
      Effect.gen(function* () {
        const quirky = yield* CslLocale.fromXml(
          `<locale xmlns="http://purl.org/net/xbiblio/csl" version="1.0">
          <term name="and"><single>et</single></term>
          <term><single>nameless</single></term>
          <term name="page"><single>page</single></term>
          <term name="page" form="short"><single>p.</single><multiple>pp.</multiple></term>
        </locale>`,
        );
        assert.strictEqual(quirky.id, "en-US");
        assert.strictEqual(Option.getOrNull(CslLocale.term(quirky, "and")), "et");
        assert.strictEqual(Option.getOrNull(CslLocale.term(quirky, "page")), "page");
        assert.strictEqual(
          Option.getOrNull(CslLocale.term(quirky, "page", { form: "short", plural: "multiple" })),
          "pp.",
        );
      }),
  );

  it.effect("fails not-well-formed on an empty document", () =>
    Effect.map(Effect.flip(CslStyle.fromXml("")), (error) => {
      assert.ok(error instanceof CslXmlError);
      assert.strictEqual(error.reason, "not-well-formed");
    }),
  );
});
