# AGENTS.md

Read [README.md](README.md) and [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) first; this file adds only what is specific to agents.

## Before changing code

- Read [packages/effect-bib/AGENTS.md](packages/effect-bib/AGENTS.md): it states the package's boundary and invariants (the `BiblioRecord` wire shape, the browser-safe root entry, total decoders, the request policy).
- Read the issue you're working on in full, comments included, and re-check its claims against current `trunk`.

## Pitfalls

- `vp run check` and the tests build `dist/` first; `tests/entry-points.test.ts` and the dist-consumer fixture check the built output, not `src/`.
- `vp run -r docgen` executes every `@example`: one that throws or fails to type-check is a red gate.
- **Publish only through the Release workflow** (read-only build/pack, isolated OIDC tarball publishing, then a separate tag job). Release-path registry calls go through `vp pm`, never `npm` / `pnpm` directly.
- The BibTeX oracle and CSL suite tests need `oracles:fetch` (network); they skip locally without it and fail under CI.
- Lookup errors must not contain request URLs, contact parameters, credentials or unnecessary upstream response details. `RefusedUrl` redacts userinfo, query and fragment; every upstream body, including fixed-host JSON, has time and streamed-byte bounds.
- Write idiomatic Effect v4 and read `node_modules/effect` rather than guessing an API. Non-idiomatic code you find outside your change (hand-rolled utilities Effect provides, ad-hoc error handling, `null` where `Option` fits) gets an issue listing the sites and the replacement, unless the fix is trivial.

## Process

- You may open PRs in this repository, and should watch them through CI and review.
- Out-of-scope work you notice: file an issue (search for duplicates first) and move on.
- Use the GitHub MCP tools or `gh`, whichever is available. Write only to `thomasfosterau/effect-bib`; with `gh`, pass `-R thomasfosterau/effect-bib` when the cwd might be another checkout.

## Git hooks

- **`VP_GIT_HOOKS=0` is the recommended way to skip Git hooks.** Use it only when a hook fails for a reason unrelated to the changes being made or committed, such as a sandbox or tooling failure. If a hook fails because of those changes, fix the changes and rerun the hook instead of skipping it.

## Tests

Follow the shared [testing policy](https://github.com/thomasfosterau/create/blob/trunk/docs/testing.md): lints and type checks first; unit tests only for what they can't check, and never trivial; integration tests with mocked collaborators before end-to-end tests. Say in the PR which level a new test belongs to.

## Pull requests

- **Write the PR body with the `pr` skill** from Matt Pocock's skills (`mattpocock-skills:pr`), filling in the repository's pull request template where there is one.
- **Size PRs by judgment, not rules.** Fewer PRs are better: each one costs a CI run and can conflict with others, so don't slice a change into many small PRs. But don't hold back work that's ready to merge while a small remaining piece is finished: open it, and follow up. Keep each PR reviewable. An issue or a thread can take one PR or several, and one PR can cover several issues; do what makes sense.
- **Resolve merge conflicts before you hand a PR over.** Rebase onto `origin/trunk` and push; a PR that conflicts with `trunk` isn't finished.
- **Mark the PR ready for review before CI runs.** As soon as the initial implementation is pushed, undraft the PR — do not wait for CI to finish, for reviews, or for the owner to do it.
- **Watch the PR through to merge.** Monitor CI runs and review activity without being prompted. Fix CI failures, resolve merge conflicts, and address review findings yourself. The task is not done until the PR is merged or explicitly closed; do not stop at "opened a draft and waited."
- **Identify yourself as an agent.** End every PR body and issue you open with a footer line: `— Opened by <agent name> (AI agent)`.

## Fallow

The `fallow` agent skill is linked into `.claude/skills/` and `.agents/skills/` from the installed `fallow` package after `vp install`; repository-specific rules (the pre-commit audit, tracing before deleting) are in docs/CONTRIBUTING.md.
