# Publishing

Releases use [Changesets](https://github.com/changesets/changesets) and npm [trusted publishing](https://docs.npmjs.com/trusted-publishers) (OIDC) through `vp pm publish` (pnpm); there is no `NPM_TOKEN`, no npm CLI in the release workflow and no publish script.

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
2. **npm package → Settings → Trusted Publisher**: GitHub Actions, repository `thomasfosterau/effect-bib`, workflow `release.yml`, environment `release`. Remove any automation tokens. For a package not yet on npm, follow **First publish / new package** below.
3. Deploy [`alchemy.run.ts`](../alchemy.run.ts) for the `release` environment, the rulesets and the security settings (below).

[`alchemy.run.ts`](../alchemy.run.ts) declares the `release` environment (deployments from `trunk` only, the owner as a required reviewer), the `trunk` and release-tag rulesets, immutable releases, Dependabot alerts, private vulnerability reporting and secret scanning with push protection. The live `Default` ruleset stays beside the declared `Trunk protection` one, because it holds the Copilot code review rule, which Alchemy can't declare. The owner runs it, never CI or an agent:

```sh
vp run github:plan     # what differs from the live settings
vp run github:deploy   # applies it
```

Both need a `GITHUB_TOKEN` with admin access to this repository, and `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` for the state store, from the environment or an untracked `.env`. A later plan shows any setting changed by hand.

## First publish / new package

npm can attach a Trusted Publisher only to a package that already exists. Check out the Version Packages PR head and confirm which package versions are absent from npm. Use the repository-pinned pnpm through `vp` for installation, building and packing; use the npm CLI only for login, tarball publication and logout. Publish **only the unpublished package(s)**. Do not use the release task for this manual step: it can publish other unpublished packages and create local tags.

```sh
vp install --frozen-lockfile
vp run -r build
PACK_DIR="$PWD/.first-publish"
mkdir -p "$PACK_DIR"
(cd <package-directory> && vp pm pack --pack-destination "$PACK_DIR")
npm login
npm publish "$PACK_DIR/<tarball>" --access public
npm logout
```

Run from the repository root. Replace `<package-directory>` with only the unpublished package's directory (`.` for a root package) and `<tarball>` with the filename printed by `vp pm pack`. Repeat only the pack, login, publish and logout steps for each additional unpublished package; never republish a version already on npm.

Do not push local tags, including with `git push origin --tags`. After the Version Packages PR merges, the release workflow skips versions already on npm and creates the tags and GitHub releases.

After the first publish creates the npm package, configure its Trusted Publisher on npmjs.com for GitHub Actions: repository `thomasfosterau/effect-bib`, workflow `release.yml`, environment `release`. Under **Allowed actions**, enable **Allow `npm publish` / Direct publishing**. npm defaults new Trusted Publishers to staged publishing only; without this setting, the release workflow fails with `403 OIDC permission denied for this action`. Configure the Trusted Publisher within 2 days of running the release workflow so it does not expire; a new unused binding expires after 2 days.
