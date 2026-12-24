---
"@thomasfosterau/effect-bib": minor
---

Look up by PMID, arXiv id, or whatever identifier you have.

- **`BiblioLookup.byPmid`** reads an article from PubMed, up to 200 lookups to a request, with the fields `parseMedline` gives.
- **`BiblioLookup.byArxiv`** resolves an arXiv id through the DOI arXiv registers for it.
- **`BiblioLookup.byIdentifier`** takes a DOI, arXiv id, PMID, PMCID, ISBN or web address and looks it up in the right place. An implementation of `BiblioLookup` of your own needs these three methods.
- **`credentials.ncbiApiKey`** raises PubMed's default limit from 3 requests a second to 10.
- `LookupSource` gains `"pubmed"`, and `InvalidIdentifier.kind` gains `"arxiv"`, `"pmid"` and `"unknown"`.
