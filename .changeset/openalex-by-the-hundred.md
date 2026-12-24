---
"@thomasfosterau/effect-bib": minor
---

Look many DOIs up at once, use an OpenAlex API key, and keep to Crossref's and OpenAlex's published limits.

- **`BiblioLookup.byDois(dois)`** asks OpenAlex for 100 DOIs in each request and returns a `HashMap` of the records found. An implementation of `BiblioLookup` of your own, such as a test stub, needs the new method.
- **`credentials: { openAlexApiKey }`** on `biblioLookupLayer` and `biblioLookupClientLayer` takes a `Redacted` key and sends it to OpenAlex alone.
- **Crossref and OpenAlex are now limited by default**, to the rates they publish for callers with or without an email address or a key, and Crossref's rate limit headers can slow a rate down. Name a source in `limits` to replace its default; `{}` lifts it.
- **Concurrent `byDoiRecord` lookups share requests** to Crossref, and give the same records as before.
