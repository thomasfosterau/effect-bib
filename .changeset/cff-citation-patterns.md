---
"@thomasfosterau/effect-bib": minor
---

Add a Citation File Format 1.2.0 reader and writer behind the new `./yaml` entry point, using full `effect/encoding/Yaml` parsing while keeping the root entry browser-safe. Map software and dataset metadata, people and entities, identifiers, dates, licenses, keywords, repository URLs, preferred citations and references to the existing bibliographic record model, with bounded total parsing and round-trip tests.

Add compiled JabRef-style citation-key patterns with typed parse errors, author/title/field markers, left-to-right modifiers, regeneration options and BibTeX-writer integration. Preserve the existing `authorYEARword` default, own-key behavior, stop words, unsafe-character cleaning and collision suffixes when no pattern is supplied.
