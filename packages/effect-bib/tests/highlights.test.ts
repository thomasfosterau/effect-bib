import * as Option from "effect/Option";
import { assert, describe, expect, it } from "vite-plus/test";
import {
  type Highlight,
  type HighlightOutcome,
  highlightMatchInput,
  parseKindleClippings,
  parseReadwiseCsv,
} from "@thomasfosterau/effect-bib/Highlights";

const parsed = (outcomes: readonly HighlightOutcome[]): Highlight[] =>
  outcomes.flatMap((outcome) => (outcome.outcome === "parsed" ? [outcome.highlight] : []));

const reasons = (outcomes: readonly HighlightOutcome[]): string[] =>
  outcomes.flatMap((outcome) => (outcome.outcome === "skipped" ? [outcome.reason] : []));

const clipping = (title: string, meta: string, text: string): string =>
  `${title}\n${meta}\n\n${text}\n==========\n`;

describe("parseKindleClippings", () => {
  it("reads the book, page, location, date and text", () => {
    const [highlight] = parsed(
      parseKindleClippings(
        clipping(
          "\uFEFFSapiens: A Brief History (Harari, Yuval Noah)",
          "- Your Highlight on page 12 | Location 180-82 | Added on Tuesday, 3 March 2020 14:05:12",
          "Culture tends to argue\nthat it forbids only the unnatural.",
        ),
      ),
    );
    assert(highlight !== undefined);
    expect(highlight.kind).toBe("highlight");
    expect(highlight.text).toBe("Culture tends to argue that it forbids only the unnatural.");
    expect(highlight.title).toEqual(Option.some("Sapiens: A Brief History"));
    expect(highlight.authors).toEqual([{ family: "Harari", given: "Yuval Noah" }]);
    expect(highlight.page).toEqual(Option.some({ start: "12", end: Option.none() }));
    expect(highlight.location).toEqual(Option.some({ start: 180, end: Option.some(182) }));
    expect(highlight.highlightedAt).toEqual(Option.some("2020-03-03T14:05:12"));
    expect(highlight.source).toBe("kindle");
  });

  it("reads month-first dates with a meridiem, roman pages and several authors", () => {
    const [highlight] = parsed(
      parseKindleClippings(
        clipping(
          "Good Omens (Terry Pratchett; Neil Gaiman)",
          "- Your Highlight on page xiv-xv | Loc. 1234-36 | Added on Friday, March 6, 2020 2:05 PM",
          "Text.",
        ),
      ),
    );
    assert(highlight !== undefined);
    expect(highlight.authors).toHaveLength(2);
    expect(highlight.page).toEqual(Option.some({ start: "xiv", end: Option.some("xv") }));
    expect(highlight.location).toEqual(Option.some({ start: 1234, end: Option.some(1236) }));
    expect(highlight.highlightedAt).toEqual(Option.some("2020-03-06T14:05:00"));
  });

  it("leaves an unreadable date and a title without authors as they are", () => {
    const [highlight] = parsed(
      parseKindleClippings(
        clipping("Untitled notes", "- Your Highlight | Added on 40 Smarch 2020 25:99", "Text."),
      ),
    );
    assert(highlight !== undefined);
    expect(highlight.title).toEqual(Option.some("Untitled notes"));
    expect(highlight.authors).toEqual([]);
    expect(highlight.highlightedAt).toEqual(Option.none());
    expect(highlight.location).toEqual(Option.none());
    expect(highlight.page).toEqual(Option.none());
  });

  it("attaches a note to the highlight whose range holds it, before or after", () => {
    const book = "Sapiens (Harari, Yuval Noah)";
    const outcomes = parseKindleClippings(
      clipping(book, "- Your Highlight on Location 100-110", "First.") +
        clipping(book, "- Your Note on Location 110", "My note.") +
        clipping(book, "- Your Note on Location 200", "Note first.") +
        clipping(book, "- Your Highlight on Location 195-205", "Second."),
    );
    const highlights = parsed(outcomes);
    expect(highlights.map((h) => [h.text, Option.getOrNull(h.note)])).toEqual([
      ["First.", "My note."],
      ["Second.", "Note first."],
    ]);
  });

  it("keeps a note that annotates no highlight as its own entry", () => {
    const outcomes = parseKindleClippings(
      clipping("A (B, C)", "- Your Highlight on Location 1-2", "One.") +
        clipping("Other (D, E)", "- Your Note on Location 2", "Elsewhere.") +
        clipping("Other (D, E)", "- Your Note on Location 9", "Far."),
    );
    expect(parsed(outcomes).map((h) => [h.kind, h.text])).toEqual([
      ["highlight", "One."],
      ["note", "Elsewhere."],
      ["note", "Far."],
    ]);
    const unlocated = parseKindleClippings(
      clipping("A (B, C)", "- Your Note", "Unlocated.") +
        clipping("A (B, C)", "- Your Highlight on Location 5", "Point.") +
        clipping("A (B, C)", "- Your Note on Location 5", "On the point."),
    );
    expect(parsed(unlocated).map((h) => [h.kind, h.text, Option.getOrNull(h.note)])).toEqual([
      ["note", "Unlocated.", null],
      ["highlight", "Point.", "On the point."],
    ]);
  });

  it("skips bookmarks, empty and clipping-limited entries, and malformed ones", () => {
    const outcomes = parseKindleClippings(
      clipping("A (B, C)", "- Your Bookmark on Location 5", "") +
        clipping("A (B, C)", "- Your Highlight on Location 6", "   ") +
        clipping(
          "A (B, C)",
          "- Your Highlight on Location 7",
          "<You have reached the clipping limit for this item>",
        ) +
        "Just one line\r\n==========\r\n",
    );
    expect(reasons(outcomes)).toEqual(["bookmark", "no-text", "no-text", "malformed"]);
    const last = outcomes.at(-1);
    assert(last?.outcome === "skipped" && Option.isSome(last.position));
    expect(last.position.value.line).toBe(16);
  });

  it("bounds the input, the records and the text", () => {
    const one = clipping("A (B, C)", "- Your Highlight on Location 1", "x".repeat(50));
    expect(parseKindleClippings(one, { maxInputLength: 10 })).toEqual([
      { outcome: "skipped", reason: "too-large", position: Option.none() },
    ]);
    const capped = parseKindleClippings(one.repeat(3), { maxRecords: 2, maxTextLength: 5 });
    expect(reasons(capped)).toEqual(["truncated"]);
    expect(parsed(capped).map((h) => h.text)).toEqual(["xxxxx", "xxxxx"]);
    expect(parseKindleClippings("")).toEqual([]);
  });
});

const READWISE_HEADER =
  "Highlight,Book Title,Book Author,Amazon Book ID,Note,Color,Tags,Location Type,Location,Highlighted at";

describe("parseReadwiseCsv", () => {
  it("reads each column", () => {
    const [highlight] = parsed(
      parseReadwiseCsv(
        `${READWISE_HEADER}\n"Quoted, with a comma",Sapiens,Yuval Noah Harari and Someone Else,B00ICN066A,A note,yellow,"history, favourite",location,180,2021-03-04 05:06:07+00:00`,
      ),
    );
    assert(highlight !== undefined);
    expect(highlight.text).toBe("Quoted, with a comma");
    expect(highlight.title).toEqual(Option.some("Sapiens"));
    expect(highlight.authors).toHaveLength(2);
    expect(highlight.asin).toEqual(Option.some("B00ICN066A"));
    expect(highlight.note).toEqual(Option.some("A note"));
    expect(highlight.color).toEqual(Option.some("yellow"));
    expect(highlight.tags).toEqual(["history", "favourite"]);
    expect(highlight.location).toEqual(Option.some({ start: 180, end: Option.none() }));
    expect(highlight.page).toEqual(Option.none());
    expect(highlight.highlightedAt).toEqual(Option.some("2021-03-04T05:06:07+00:00"));
    expect(highlight.source).toBe("readwise");
  });

  it("reads pages, leaves other location kinds out, and skips rows without text", () => {
    const outcomes = parseReadwiseCsv(
      `\uFEFF${READWISE_HEADER.toUpperCase()}\r\nOne,B,,,,,,page,42,\r\nTwo,B,,,,,,order,3,not a date\r\n,B,,,,,,,,\r\n`,
    );
    const [one, two] = parsed(outcomes);
    assert(one !== undefined && two !== undefined);
    expect(one.page).toEqual(Option.some({ start: "42", end: Option.none() }));
    expect(two.location).toEqual(Option.none());
    expect(two.page).toEqual(Option.none());
    expect(two.highlightedAt).toEqual(Option.none());
    expect(two.authors).toEqual([]);
    expect(two.tags).toEqual([]);
    expect(reasons(outcomes)).toEqual(["no-text"]);
  });

  it("refuses a file without a Highlight column, and bounds the input and rows", () => {
    expect(parseReadwiseCsv("Title,Author\nA,B")).toEqual([
      { outcome: "skipped", reason: "malformed", position: Option.none() },
    ]);
    expect(parseReadwiseCsv("")).toEqual([
      { outcome: "skipped", reason: "malformed", position: Option.none() },
    ]);
    const rows = `${READWISE_HEADER}\nA,T\nB,T\nC,T`;
    expect(parseReadwiseCsv(rows, { maxInputLength: 10 })).toEqual([
      { outcome: "skipped", reason: "too-large", position: Option.none() },
    ]);
    const capped = parseReadwiseCsv(rows, { maxRecords: 2 });
    expect(parsed(capped).map((h) => h.text)).toEqual(["A", "B"]);
    expect(reasons(capped)).toEqual(["truncated"]);
  });
});

describe("highlightMatchInput", () => {
  it("projects the book for matching", () => {
    const [highlight] = parsed(
      parseKindleClippings(clipping("Sapiens (Harari, Yuval Noah)", "- Your Highlight", "T.")),
    );
    assert(highlight !== undefined);
    expect(highlightMatchInput(highlight)).toEqual({
      title: "Sapiens",
      authors: ["Yuval Noah Harari"],
    });
    expect(highlightMatchInput({ ...highlight, title: Option.none(), authors: [] })).toEqual({
      title: "",
      authors: [],
    });
  });
});
