---
"@thomasfosterau/effect-bib": patch
---

Fix the BibTeX scanner reading `\@`-escaped commands inside a `@preamble` body as entries: `@preamble` blocks are now consumed whole (their bodies are LaTeX code, not BibTeX), while `@comment` bodies are still scanned for entries inside, as before. Previously `@preamble{"…\@ifundefined{url}…"}` produced spurious `url` and `bibcyr` entries.
