---
'web-ai-evals': minor
---

Check that each Chrome channel is its latest release. Runs look up the newest fully rolled-out version of every Chrome channel (Chrome's public version history API), record it in `run.browsers[].freshness` and each cell's environment, log a warning and show a banner in reports when a browser is behind. `--require-latest` (or `run.requireLatest`) skips a channel that is a major version behind and exits 3; the nightly workflow uses it. `doctor` prints the check. Turn it off with `run.checkLatest: false` or `WAE_NO_VERSION_CHECK=1`.
