---
"@thomasfosterau/effect-bib": patch
---

Bound fixed-host JSON lookups to ten seconds and `MAX_INPUT_LENGTH` bytes, and preserve required services in `withFetchTimeout`'s type. Lookup errors no longer disclose request URLs, contact parameters, credentials or unnecessary upstream response details. `RefusedUrl` now omits URL credentials, query and fragment, and uses `<unparseable URL>` when the input cannot be parsed.
