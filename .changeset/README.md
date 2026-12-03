# Changesets — ForgeJS Release & Versioning Workflow

ForgeJS uses [Changesets](https://github.com/changesets/changesets) with synchronized (`fixed`) versioning across all 25 `@forge-fr/*` workspace packages so every release maintains strict internal version parity.

## Adding a Changeset (Contributors & Maintainers)

When submitting a pull request that changes any package under `packages/*`, run:

```bash
npm run changeset
```

Follow the prompts to select the affected `@forge-fr/*` package(s), bump level (`patch`, `minor`, or `major`), and a clear user-facing summary. Commit the generated `.changeset/<name>.md` file with your PR.

## Automated Release Flow (Public Repo `forge-fr/forgejs`)

1. When PRs containing `.changeset/*.md` files are merged to `main`, the **Release** workflow automatically opens or updates a **"Version Packages"** pull request via `npm run version-packages` (which runs `changeset version` + `scripts/sync-release-version.mjs` to synchronize internal ranges, `FORGE_CORE_VERSION`, CLI templates, official plugin versions, and root `CHANGELOG.md`).
2. Merging the **"Version Packages"** PR automatically:
   - Runs the full 25-package Release Gate (`build`, `packages:validate`, `typecheck`, `npm audit`, `docs:verify`, `packages:verify`).
   - Publishes all 25 `@forge-fr/*` packages in topological order to **public npm** (`https://registry.npmjs.org` with OIDC provenance) and **GitHub Packages** (`https://npm.pkg.github.com`).
   - Runs `scripts/github-release.mjs` to create the `v<version>` Git tag and publish a **GitHub Release** displaying the version, formatted `CHANGELOG.md` release notes, and verified `.tgz` + `SHA256SUMS.txt` assets.

## Local Preview Commands

```bash
# Preview the exact GitHub Release notes & package table for the current version
npm run release:notes

# Apply pending changesets locally (bumps versions + syncs constants + updates CHANGELOG.md)
npm run version-packages
```
