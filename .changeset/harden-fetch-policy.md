---
"@thomasfosterau/effect-bib": patch
---

Harden guarded fetches against trailing-dot SSRF bypasses and unsafe redirect handling. Only standard redirect statuses are followed, intermediate response bodies are cancelled, cross-origin credentials are stripped, HTTPS-to-HTTP downgrades are refused, and redirects that rewrite a request to GET also discard its body and entity headers.
