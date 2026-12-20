# Publishing

Releases use [Changesets](https://github.com/changesets/changesets) and npm [trusted publishing](https://docs.npmjs.com/trusted-publishers) (OIDC) through `vp pm publish` (pnpm); there is no `NPM_TOKEN`, no npm CLI and no publish script.

## Flow

1. Commit a changeset (`vp exec changeset`) with each change to the published package.
2. On `trunk`, the [Release workflow](../.github/workflows/release.yml) opens or updates the "chore: version packages" PR (`pnpm run version`: `changeset version`, then `vp fmt`, since `.changeset/config.json` sets `"format": false`, then a lockfile refresh).
3. Merging that PR runs three isolated jobs:
   - **Build** (`contents: read`, no `id-token`) installs with `--ignore-scripts` and no cache, runs the existing build/dist checks, and uses `changesets/action/pack` to emit tarballs plus `publish-plan.json` with SHA-256 integrity metadata. It publishes nothing unless the commit is the merge of the `chore: version packages` PR.
   - **Publish** (the protected `release` environment, `contents: read` and `id-token: write`) installs nothing, downloads the artifact into a fresh temporary directory, verifies every tarball and its package name/version, then publishes those exact tarballs with `vp pm publish --ignore-scripts`.
   - **Tag** (`contents: write`, no `id-token`) runs only after publishing succeeds and pushes the Changesets tags and GitHub releases.

`vp run release:dry-run` builds and lists what `vp pm publish` would publish, without publishing or tagging.

The release jobs install with `--ignore-scripts` and set `pnpm_config_verify_deps_before_run: "false"`, so no lifecycle script runs while a job holds `id-token: write`; the build emits the same `dist/` on the unpatched `tsc`. Don't add `--provenance`: pnpm attaches provenance by itself under trusted publishing from a public repository (from a private one, the publish would need `--no-provenance`).

## One-time setup

1. **Settings → Actions → General**: allow GitHub Actions to create pull requests.
2. **npm package → Settings → Trusted Publisher**: GitHub Actions, repository `thomasfosterau/effect-bib`, workflow `release.yml`, environment `release`. Remove any automation tokens. A new package name must be published once by hand first, from a clean `trunk` as `thomasfosterau`: `vp install --frozen-lockfile`, `vp run release:dry-run`, then `vp run release`, then `git push origin --tags`. Never publish from a package directory.
3. **Settings → Environments → `release`**: deployments from `trunk` only; the owner as a required reviewer.
4. **Protect `trunk`**: require PRs and the `ci (node lts)` / `ci (node latest)` checks.
