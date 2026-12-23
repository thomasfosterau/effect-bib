---
"@thomasfosterau/effect-bib": minor
---

Lookups can now be rate limited and retried, and `LookupFailed` says what kind of failure it was.

- **`limits`** on `biblioLookupLayer` / `biblioLookupClientLayer` caps the requests in flight and the requests started per interval for each source. Off unless set.
- **`retry`** repeats transient failures with exponential backoff and honours `Retry-After`. Off unless set; `retry: {}` uses the defaults.
- **`LookupFailed.reason`** is one of `Transport`, `Status` (with `status` and `retryAfter`), `UnexpectedBody`, `Timeout`, `TooLarge` or `Redirect`, for `Effect.catchReason`. `description` is unchanged.
- **Tracing.** Lookup requests no longer produce Effect's own HTTP client spans or send trace headers, because those spans recorded the request URL, contact email included. Each request is a `BiblioLookup.request` span naming only its source.

**Migration.** `reason` is required, so code that builds a `LookupFailed` itself, such as a test stub, must add it: `new LookupFailed({ source, reason: new TransportReason(), description })`. Code that only reads or catches the error needs no change.
