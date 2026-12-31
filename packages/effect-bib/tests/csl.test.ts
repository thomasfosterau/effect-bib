/**
 * The `./Csl` entry: loading styles and locales, and rendering with them. The
 * CSL project's own suite (`csl-suite.test.ts`) checks the rules at large;
 * these need no fetch, and pin what it has no test for.
 *
 * The styles and locales here are written for these tests: the CSL project's
 * are CC BY-SA, so none is vendored.
 */

import { it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import type * as Schema from "effect/Schema";
import { assert, describe } from "vite-plus/test";
import { CslLocale, CslStyle, CslXmlError, enCslLocale } from "@thomasfosterau/effect-bib/Csl";
import { fromCslJson } from "@thomasfosterau/effect-bib/Record";
import {
  type CitationCluster,
  renderBibliography,
  renderCitations,
  renderReference,
  toHtml,
} from "@thomasfosterau/effect-bib/Render";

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

/** A style with these sections. */
const style = (
  { citation = "", bibliography = "", rest = "" },
  attributes = 'class="in-text"',
) => `<style xmlns="http://purl.org/net/xbiblio/csl" version="1.0" ${attributes}>
  <info><id>demo</id><title>Demo</title><category citation-format="author-date"/></info>
  ${rest}
  <citation>${citation}</citation>
  <bibliography>${bibliography}</bibliography>
</style>`;

const YEAR = `<date variable="issued"><date-part name="year"/></date>`;

const RECORDS = {
  article: fromCslJson({
    type: "article-journal",
    title: "A Study of <i>Things</i>",
    author: [{ family: "Ray", given: "Oakley" }],
    "container-title": "Nature",
    volume: "431",
    page: "231-232",
    issued: { "date-parts": [[2004, 3, 9]] },
  }),
  book: fromCslJson({
    type: "book",
    title: "Sapiens",
    author: [{ family: "Harari", given: "Yuval Noah" }],
    edition: "2",
    publisher: "Harper",
    issued: { "date-parts": [[2015]] },
  }),
  sequel: fromCslJson({
    type: "book",
    title: "Homo Deus",
    author: [{ family: "Harari", given: "Yuval Noah" }],
    issued: { "date-parts": [[2015]] },
  }),
  team: fromCslJson({
    type: "book",
    title: "Teamwork",
    author: [
      { family: "Ray", given: "Oakley" },
      { family: "Smith", given: "Ann B." },
      { family: "Doe", given: "John" },
    ],
  }),
};

/** One record rendered by a bibliography layout. */
const reference = (layout: string, id: keyof typeof RECORDS) =>
  Effect.map(
    CslStyle.fromXml(style({ bibliography: `<layout>${layout}</layout>` })),
    ({ citationStyle }) => renderReference(RECORDS[id], { style: citationStyle }),
  );

/** The authors of a book of three, by a name element with these attributes. */
const names = (attributes: string) =>
  reference(`<names variable="author"><name ${attributes}/></names>`, "team");

const cited = (xml: string, clusters: readonly CitationCluster[]) =>
  Effect.map(CslStyle.fromXml(xml), ({ citationStyle }) => {
    const { citations, bibliography } = renderCitations(clusters, Record.toEntries(RECORDS), {
      style: citationStyle,
    });
    return {
      citations: Array.map(citations, ({ text }) => text),
      entries: Array.map(bibliography.entries, ({ text }) => text),
    };
  });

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
        Option.getOrNull(CslLocale.term(locale, "editor", { form: "short", plural: true })),
        "Hgg.",
      );
      assert.ok(Option.isNone(CslLocale.term(locale, "no-such-term")));
      // A form falls back to the long one, which has nothing to fall back to.
      assert.ok(Option.isNone(CslLocale.term(locale, "editor")));
      assert.strictEqual(
        Option.getOrNull(CslLocale.term(locale, "et-al", { form: "symbol" })),
        "u. a.",
      );
      assert.deepStrictEqual(
        Option.map(HashMap.get(locale.dateFormats, "numeric"), ({ dateParts }) =>
          Array.map(dateParts, ({ name }) => name),
        ),
        Option.some(["year", "month", "day"]),
      );
    }),
  );

  it("reads the built-in en-US terms", () => {
    assert.strictEqual(Option.getOrNull(CslLocale.term(enCslLocale, "et-al")), "et al.");
    assert.strictEqual(
      Option.getOrNull(CslLocale.term(enCslLocale, "page", { form: "short", plural: true })),
      "pp.",
    );
    assert.strictEqual(
      Option.getOrNull(CslLocale.term(enCslLocale, "month-03", { form: "long" })),
      "March",
    );
    assert.strictEqual(
      Option.getOrNull(CslLocale.term(enCslLocale, "month-03", { form: "short" })),
      "Mar.",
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

describe("CslStyle.fromXml", () => {
  it.effect("reads the style's info and category", () =>
    Effect.gen(function* () {
      const { info, citationStyle } = yield* CslStyle.fromXml(style({}));
      assert.strictEqual(info.title, "Demo");
      assert.strictEqual(citationStyle.id, "demo");
      assert.strictEqual(citationStyle.category, "author-date");
      const note = yield* CslStyle.fromXml(style({}, 'class="note"'));
      assert.strictEqual(note.citationStyle.category, "note");
    }),
  );

  it.effect("skips what it doesn't know, and needs no info or bibliography", () =>
    Effect.gen(function* () {
      const { citationStyle } = yield* CslStyle.fromXml(
        `<style><citation><layout><bogus/><text variable="title"/></layout></citation></style>`,
      );
      assert.strictEqual(citationStyle.id, "csl-style");
      const rendered = renderCitations([{ cites: [{ id: "book" }] }], Record.toEntries(RECORDS), {
        style: citationStyle,
      });
      assert.deepStrictEqual(
        Array.map(rendered.citations, ({ text }) => text),
        ["Sapiens"],
      );
      assert.deepStrictEqual(rendered.bibliography.entries, []);
    }),
  );

  it.effect("sorts records by the bibliography's keys", () =>
    Effect.map(
      CslStyle.fromXml(
        style({
          bibliography: `<sort><key variable="title"/></sort><layout><text variable="title"/></layout>`,
        }),
      ),
      ({ citationStyle }) => {
        const keys = Array.map([RECORDS.sequel, RECORDS.book], citationStyle.sortKey);
        assert.deepStrictEqual(Array.sort(keys, Order.String), keys);
        assert.notStrictEqual(keys[0], keys[1]);
      },
    ),
  );

  it.effect("sorts a date that is only words by them", () =>
    Effect.map(
      CslStyle.fromXml(
        style({
          bibliography: `<sort><key variable="issued"/></sort><layout><text variable="title"/></layout>`,
        }),
      ),
      ({ citationStyle }) => {
        const undated = fromCslJson({
          type: "book",
          title: "Undated",
          issued: { literal: "n.d." },
        });
        assert.include(citationStyle.sortKey(undated), "n.d.");
      },
    ),
  );

  it.effect("names the parent of a dependent style", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        CslStyle.fromXml(
          `<style><info><id>child</id><link href="https://example.org/parent" rel="independent-parent"/></info></style>`,
        ),
      );
      assert.strictEqual(error.reason, "dependent-style");
      assert.strictEqual(error.parent, "https://example.org/parent");
    }),
  );

  it.effect("stops at a macro that calls itself", () =>
    Effect.gen(function* () {
      const loop = `<macro name="loop"><text value="x"/><text macro="loop"/><text macro="loop"/></macro>`;
      const { citationStyle } = yield* CslStyle.fromXml(
        style({ rest: loop, bibliography: `<layout><text macro="loop"/></layout>` }),
      );
      const text = renderReference(RECORDS.book, { style: citationStyle });
      assert.isBelow(text.length, 1_000_000);
    }),
  );
});

describe("rendering", () => {
  it.effect("joins what a choose renders with the delimiter of the group it is in", () =>
    Effect.map(
      reference(
        `<group delimiter=" "><choose><if is-numeric="edition">
          <number variable="edition" form="ordinal"/><label variable="edition" form="short"/>
        </if></choose></group>`,
        "book",
      ),
      (text) => {
        assert.strictEqual(text, "2nd ed.");
      },
    ),
  );

  it.effect("drops a group whose variables are all empty, with its terms", () =>
    Effect.map(
      reference(
        `<text variable="title"/><group prefix=" (" suffix=")"><text term="in" suffix=" "/><text variable="container-title"/></group>`,
        "book",
      ),
      (text) => {
        assert.strictEqual(text, "Sapiens");
      },
    ),
  );

  it.effect("keeps the record's markup, and flips italics in italics", () =>
    Effect.map(
      CslStyle.fromXml(
        style({ bibliography: `<layout><text variable="title" font-style="italic"/></layout>` }),
      ),
      ({ citationStyle }) => {
        const { entries } = renderBibliography([RECORDS.article], { style: citationStyle });
        assert.deepStrictEqual(
          Array.map(entries, ({ rich }) => toHtml(rich)),
          [`<i>A Study of <span style="font-style:normal;">Things</span></i>`],
        );
      },
    ),
  );

  it.effect("puts punctuation inside a closing quote only where the locale does", () =>
    Effect.gen(function* () {
      const xml = style({
        bibliography: `<layout suffix="."><text variable="title" quotes="true"/></layout>`,
      });
      const rendered = (locale: CslLocale) =>
        Effect.map(CslStyle.fromXml(xml, { locale }), ({ citationStyle }) =>
          renderReference(RECORDS.book, { style: citationStyle }),
        );
      assert.strictEqual(yield* rendered(enCslLocale), "“Sapiens.”");
      const deAT = yield* CslLocale.fromXml(DE_AT_LOCALE);
      const resolved = Option.getOrElse(
        CslLocale.resolve("de-AT", [deAT, enCslLocale]),
        () => enCslLocale,
      );
      assert.strictEqual(yield* rendered(resolved), "“Sapiens”.");
    }),
  );

  it.effect("writes names in the order, number and initials the style asks for", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* names(`and="text"`), "Oakley Ray, Ann B. Smith, and John Doe");
      assert.strictEqual(
        yield* names(
          `and="symbol" name-as-sort-order="all" initialize-with=". " delimiter-precedes-last="never"`,
        ),
        "Ray, O., Smith, A. B. & Doe, J.",
      );
      assert.strictEqual(
        yield* names(`form="short" et-al-min="3" et-al-use-first="1"`),
        "Ray et al.",
      );
      assert.strictEqual(yield* names(`form="count"`), "3");
    }),
  );

  it.effect("writes dates in the locale's format, and in the style's own", () =>
    Effect.gen(function* () {
      assert.strictEqual(
        yield* reference(`<date variable="issued" form="text"/>`, "article"),
        "March 9, 2004",
      );
      assert.strictEqual(
        yield* reference(
          `<date variable="issued" delimiter="/"><date-part name="day" form="numeric-leading-zeros"/><date-part name="month" form="short"/></date>`,
          "article",
        ),
        "09/Mar.",
      );
    }),
  );
});

const issued = (date: Schema.Json, layout: string) =>
  Effect.map(
    CslStyle.fromXml(style({ bibliography: `<layout>${layout}</layout>` })),
    ({ citationStyle }) =>
      renderReference(fromCslJson({ type: "book", title: "Dated", issued: date }), {
        style: citationStyle,
      }),
  );
const FULL_DATE = `<date variable="issued" form="text"/>`;

const days = (from: readonly number[], to: readonly number[]) =>
  issued({ "date-parts": [from, to] }, FULL_DATE);

describe("dates", () => {
  it.effect("writes the parts a range shares once", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* days([2004, 3, 9], [2004, 3, 12]), "March 9–12, 2004");
      assert.strictEqual(yield* days([2004, 3, 9], [2004, 5, 1]), "March 9–May 1, 2004");
      assert.strictEqual(yield* days([2004], [2006]), "2004–2006");
    }),
  );

  it.effect("reads a raw ISO date, and writes one that isn't as it is", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* issued({ raw: "2004-03-09" }, FULL_DATE), "March 9, 2004");
      assert.strictEqual(yield* issued({ raw: "spring, probably" }, FULL_DATE), "spring, probably");
    }),
  );
});

describe("a locale that lacks what the style asks for", () => {
  it.effect("writes the month as a number, and the date by the style's own parts", () =>
    Effect.gen(function* () {
      const locale = yield* CslLocale.fromXml(DE_DE_LOCALE);
      const { citationStyle } = yield* CslStyle.fromXml(
        style({
          bibliography: `<layout><date variable="issued" form="text"><date-part name="month"/></date></layout>`,
        }),
        { locale },
      );
      assert.strictEqual(renderReference(RECORDS.article, { style: citationStyle }), "3");
    }),
  );

  it.effect("takes an ordinal of the noun's gender, or of none", () =>
    Effect.gen(function* () {
      const terms = `<locale><terms>
        <term name="edition" gender="feminine"><single>édition</single><multiple>éditions</multiple></term>
        <term name="long-ordinal-02">deuxième</term>
        <term name="long-ordinal-02" gender-form="feminine">seconde</term>
      </terms></locale>`;
      const { citationStyle } = yield* CslStyle.fromXml(
        style({
          rest: terms,
          bibliography: `<layout><number variable="edition" form="long-ordinal"/></layout>`,
        }),
      );
      assert.strictEqual(renderReference(RECORDS.book, { style: citationStyle }), "seconde");
    }),
  );
});

describe("a document's citations", () => {
  it.effect("shows a cite of no record by its id, sorted last", () =>
    Effect.map(
      cited(
        style({
          citation: `<sort><key variable="title"/></sort><layout delimiter="; "><text variable="title"/></layout>`,
        }),
        [{ cites: [{ id: "book" }, { id: "missing" }] }],
      ),
      ({ citations }) => {
        assert.deepStrictEqual(citations, ["Sapiens; missing?"]);
      },
    ),
  );

  const authorDate = style({
    citation: `<layout prefix="(" suffix=")" delimiter="; "><group delimiter=", ">
      <names variable="author"><name form="short"/></names>${YEAR}
      <group delimiter=" "><label variable="locator" form="short"/><text variable="locator"/></group>
    </group></layout>`,
    bibliography: `<sort><key variable="author"/><key variable="title"/></sort>
      <layout suffix="."><group delimiter=" "><names variable="author"/>${YEAR}<text variable="title"/></group></layout>`,
  }).replace("<citation>", `<citation disambiguate-add-year-suffix="true">`);

  it.effect("adds year suffixes in the bibliography's order, and locators", () =>
    Effect.map(
      cited(authorDate, [
        { cites: [{ id: "book", locator: "12-14" }] },
        { cites: [{ id: "sequel" }, { id: "article" }] },
      ]),
      ({ citations, entries }) => {
        assert.deepStrictEqual(citations, [
          "(Harari, 2015b, pp. 12–14)",
          "(Harari, 2015a; Ray, 2004)",
        ]);
        assert.deepStrictEqual(entries, [
          "Yuval Noah Harari 2015a Homo Deus.",
          "Yuval Noah Harari 2015b Sapiens.",
          "Oakley Ray 2004 A Study of Things.",
        ]);
      },
    ),
  );

  it.effect("numbers and collapses cites, in the bibliography's order", () =>
    Effect.map(
      cited(
        style({
          citation: `<sort><key variable="citation-number"/></sort><layout prefix="[" suffix="]" delimiter=", "><text variable="citation-number"/></layout>`,
          bibliography: `<layout><text variable="citation-number" suffix=". "/><text variable="title"/></layout>`,
        }).replace("<citation>", `<citation collapse="citation-number">`),
        [
          { cites: [{ id: "team" }] },
          { cites: [{ id: "article" }, { id: "team" }, { id: "book" }] },
        ],
      ),
      ({ citations, entries }) => {
        assert.deepStrictEqual(citations, ["[1]", "[1–3]"]);
        assert.deepStrictEqual(entries, ["1. Teamwork", "2. A Study of Things", "3. Sapiens"]);
      },
    ),
  );

  it.effect("tells first, repeated and later notes apart", () =>
    Effect.map(
      cited(
        style(
          {
            citation: `<layout suffix="."><choose>
              <if position="ibid"><text term="ibid"/></if>
              <else-if position="subsequent"><names variable="author"><name form="short"/></names></else-if>
              <else><text variable="title"/></else>
            </choose></layout>`,
          },
          'class="note"',
        ),
        [
          { cites: [{ id: "book" }], note: 1 },
          { cites: [{ id: "book" }], note: 2 },
          { cites: [{ id: "article" }], note: 3 },
          { cites: [{ id: "book" }], note: 4 },
        ],
      ),
      ({ citations }) => {
        assert.deepStrictEqual(citations, ["Sapiens.", "Ibid.", "A Study of Things.", "Harari."]);
      },
    ),
  );
});
