---
"@thomasfosterau/effect-bib": patch
---

`parseBibliographicStream` now gives the same outcomes as `parseBibliographicFile` for malformed files, and long runs of white space or letters no longer take quadratic time.

- **Line endings.** A lone CR ends a line in RIS, MEDLINE and Refer files, as it already did in CSV, whether the file is read whole or streamed. An RIS value holding a U+2028 or U+2029 separator is kept instead of dropped.
- **Byte order mark.** An RIS file that starts with one keeps its first record, and a MEDLINE or Refer file its first tag.
- **BibTeX.** An entry type must be a name BibTeX accepts, so an `@` in a comment, such as an email address, no longer swallows the entry after it. The stream now reads entries inside `@comment`, entries with an escaped brace, and every definition of an `@string` that holds several. It applies only the macros defined before an entry, and it waits for a parent's own parent.
- **CSV.** The stream finds the header after leading blank lines and keeps a row of white space, as the whole-file parse does.
- **Speed.** The CSV and Readwise author split, the MEDLINE short-name and article-id patterns, and the Kindle title, author and date patterns are linear in the length of the input.
