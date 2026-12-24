---
"@thomasfosterau/effect-bib": minor
---

**Breaking:** three optional fields are now always present, as an `Option`:

| Field | Was | Now |
| --- | --- | --- |
| `ParseOutcome.position` | `SourcePosition`, or absent | `Option<SourcePosition>` |
| `HighlightOutcome.position`, when `skipped` | `SourcePosition`, or absent | `Option<SourcePosition>` |
| `RenderedEntry.id` | `string`, or absent | `Option<string>` |

```ts
// Before
const line = outcome.position?.line;
// After
const line = Option.map(outcome.position, (position) => position.line);
```

A parsed highlight's `position` is still a plain `SourcePosition`, since it always has one. An outcome or entry you build yourself, such as in a test, needs the field: `position: Option.none()`.
