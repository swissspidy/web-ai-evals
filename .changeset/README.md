# Changesets

This repository uses [changesets](https://github.com/changesets/changesets) to version and publish
the `web-ai-evals` package.

- Run `pnpm changeset` in a pull request that changes the package and pick a bump.
- When changesets land on `main`, the release workflow opens a "Version packages" pull request
  that bumps the version and updates `packages/web-ai-evals/CHANGELOG.md`.
- Merging that pull request stages the new version on npm, pushes the `web-ai-evals@<version>` git
  tag and creates the GitHub release.
- The version is not installable until a maintainer approves it: on npmjs.com, open the package's
  "Staged Packages" tab and approve it, or run `pnpm stage approve` (needs 2FA). To drop it, reject
  it there or with `pnpm stage reject <stage-id>`, then delete its git tag and GitHub release.

## What the release workflow needs

- "Allow GitHub Actions to create and approve pull requests" enabled under Settings → Actions →
  General, so the action can open the "Version packages" pull request.
- npm trusted publishing: on npmjs.com, the package's trusted publisher is this repository and
  `release.yml`, with the "npm stage publish" permission. `stagedPublishing` in `config.json` makes
  `changeset publish` run `pnpm stage publish`, and pnpm 12 exchanges the job's OIDC token for a
  short-lived npm credential, so there is no npm secret. Provenance comes from
  `publishConfig.provenance` in the package, and `prepack` runs the release build.

A version that is staged but not yet approved is not on the registry, so later runs try to stage it
again. npm answers that it is already staged, and `changeset publish` skips it.
