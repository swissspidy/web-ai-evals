# Changesets

This repository uses [changesets](https://github.com/changesets/changesets) to version and publish
the `web-ai-evals` package.

- Run `pnpm changeset` in a pull request that changes the package and pick a bump.
- When changesets land on `main`, the release workflow opens a "Version packages" pull request
  that bumps the version and updates `packages/web-ai-evals/CHANGELOG.md`.
- Merging that pull request stages the new version on npm, pushes the `web-ai-evals@<version>` git
  tag and creates the GitHub release.
- The version is not installable until a maintainer approves it: on npmjs.com, open the package's
  "Staged Packages" tab and approve it, or run `pnpm stage approve` (needs 2FA).
- To drop a staged version, reject it there or with `pnpm stage reject <stage-id>`, then add a
  changeset and merge the "Version packages" pull request for the next version. Until that merges,
  every push to `main` stages the rejected version again, because `changeset publish` only checks
  whether the version is on npm. Once the next version is out, delete the rejected version's git tag
  and GitHub release.

## What the release workflow needs

- "Allow GitHub Actions to create and approve pull requests" enabled under Settings → Actions →
  General, so the action can open the "Version packages" pull request.
- npm trusted publishing: on npmjs.com, the package's trusted publisher is this repository and
  `release.yml`, with the "npm stage publish" permission. `stagedPublishing` in `config.json` makes
  `changeset publish` run `pnpm stage publish`, and pnpm 12 exchanges the job's OIDC token for a
  short-lived npm credential, so there is no npm secret. Provenance comes from
  `publishConfig.provenance` in the package, and `prepack` runs the release build.

A version that is staged but not yet approved is not on the registry, so later runs try to stage it
again and npm answers 409 "Cannot stage previously published version". changesets is meant to skip
that but doesn't recognize pnpm 12's error, so the workflow runs `changeset publish` through
`scripts/changeset-publish.mjs`, which lets the run pass when that 409 is the only failure.

changesets creates the git tag and GitHub release only when it stages a version. If you delete them
while the version waits for approval, recreate them by hand once it is approved, on the commit the
staging run ran on (its "Release" workflow run shows the commit), not on the current `main`:
`gh release create web-ai-evals@<version> --target <commit>`, with the `CHANGELOG.md` entry as notes.
