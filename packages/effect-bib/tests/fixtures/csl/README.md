# CSL test suite

What `tests/csl-suite.test.ts` checks: the `./Csl` processor against the official [CSL test suite](https://github.com/citation-style-language/test-suite), with the official [locales](https://github.com/citation-style-language/locales).

| Fetched | Commit | Licence |
| --- | --- | --- |
| `citation-style-language/test-suite`, `processor-tests/humans/` | `6eefc5b07c6969ab8999e48542acbcc131cba864` | none stated |
| `citation-style-language/locales` | `770274395f4f320ddd2e901a0e015b7892f0ebda` | CC BY-SA 3.0 |

Neither is vendored: `vp run oracles:fetch` clones both into the git-ignored `.oracles/`. CI fetches them before the tests; locally the comparison skips until then.

775 of the 845 tests pass. HTML entities and the space between tags are normalised before comparing.

## Divergences

`divergences.json` lists every test that fails, by area. The test pins it exactly, so a change that breaks a test fails, and so does one that fixes one: shrink the list with `ORACLE_BASELINE=write vp test run tests/csl-suite.test.ts` and review the diff. `ORACLE_REPORT=<file>` writes what each failing test expects and gives.

The suite was written for citeproc-js, and most of the list is that processor's own behaviour, not the CSL specification's:

- Input that CSL-JSON doesn't have: name parts and dates hidden in the `note` field, `nodecor` and `font-weight: normal` spans, escaped tags.
- An error message as output (`CSL STYLE ERROR`), and an entry left out of the bibliography when it renders nothing: we keep it empty, so the entries line up with the records.
- Unicode superscript characters turned into markup, and its extensions to ordinal terms.
- `ibid` between citations in the text and in notes.
- Where its year suffixes go when names are cut short or cites are collapsed.

The rest are gaps: markup inside names, some nested quotation marks, title case across a no-break space, and a few cases of plural locators.
