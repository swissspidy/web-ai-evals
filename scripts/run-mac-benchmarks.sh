#!/usr/bin/env bash
#
# Run the showcase benchmarks on an Apple silicon Mac and keep one report per machine,
# reports/<chip>/ (e.g. reports/m4-pro/), up to date. Commits the results for you to push.
#
#   scripts/run-mac-benchmarks.sh                       # first time: everything, full suites
#   scripts/run-mac-benchmarks.sh                       # again: adds missing cells, retries failed ones
#   scripts/run-mac-benchmarks.sh --browsers edge       # only retry/add Edge's cells
#   scripts/run-mac-benchmarks.sh --browsers edge --backends edge-builtin --rerun   # run those again
#   scripts/run-mac-benchmarks.sh --fresh               # start the machine's report over
#   scripts/run-mac-benchmarks.sh --limit 20 --out reports/scratch   # a quick pass, somewhere else
#
# What it does:
#   1. Checks Node 24+, pnpm, Google Chrome, and Microsoft Edge (any channel,
#      preferring Dev or Canary; offers to install Edge Dev with Homebrew).
#   2. Once per machine: opens Edge so you can turn on the Prompt API flag
#      for Edge's built-in model in the benchmark profile.
#   3. Builds the project, runs `doctor`, then runs showcase.config.ts with
#      --require-latest (a Chrome or Edge channel a major version behind is skipped). If the folder
#      already has a run.json, the run amends it: cells it is missing run, cells that
#      failed run again (--retry), and with --rerun all selected cells run again.
#   4. Writes run.json, index.html, summary.md, mtp.html, doctor.txt and run.log into the
#      folder and commits it on a new branch bench/<chip>-<date>.
#
# It never pushes: run the `git push` it prints at the end.
set -euo pipefail

cd "$(dirname "$0")/.."

LIMIT=""
BROWSERS=""
BROWSERS_GIVEN=0
BACKENDS=""
SUITES=""
OUT=""
FRESH=0
RERUN=0
while [ $# -gt 0 ]; do
  case "$1" in
    --limit) LIMIT="$2"; shift 2 ;;
    --browsers) BROWSERS="$2"; BROWSERS_GIVEN=1; shift 2 ;;
    --backends) BACKENDS="$2"; shift 2 ;;
    --suites) SUITES="$2"; shift 2 ;;
    --out) OUT="${2%/}"; shift 2 ;;
    --fresh) FRESH=1; shift ;;
    --rerun) RERUN=1; shift ;;
    # Kept from earlier versions: resuming is now what a run into an existing folder does.
    --resume) OUT=$(dirname "$2"); shift 2 ;;
    -h|--help) sed -n '2,27p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 1 ;;
  esac
done

say() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[33mwarning:\033[0m %s\n' "$*"; }
die() { printf '\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }
ask() { local reply; read -r -p "$1 [y/N] " reply; [[ "$reply" =~ ^[Yy] ]]; }

# --- 1. Prerequisites -------------------------------------------------------

say "Checking prerequisites"
[ "$(uname -s)" = "Darwin" ] || warn "this script is written for macOS; continuing anyway"
[ "$(uname -m)" = "arm64" ] || warn "not Apple silicon: GPU results won't be comparable"

command -v node >/dev/null || die "Node.js is not installed (brew install node)"
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
[ "$NODE_MAJOR" -ge 24 ] || die "Node 24+ is needed, found $(node -v) (brew install node)"
if ! command -v pnpm >/dev/null; then
  echo "pnpm not found, enabling it with corepack"
  corepack enable
fi

CHROME_APP="/Applications/Google Chrome.app"
[ -d "$CHROME_APP" ] || die "Google Chrome is not installed in /Applications (https://www.google.com/chrome/)"

# Edge: any installed channel, preferring Dev and Canary, where the Prompt API (Aion Instruct)
# ships first. Playwright finds each channel by its app name in /Applications.
find_edge() {
  local entry name
  for entry in "Microsoft Edge Dev:msedge-dev" "Microsoft Edge Canary:msedge-canary" "Microsoft Edge Beta:msedge-beta" "Microsoft Edge:msedge"; do
    name=${entry%%:*}
    if [ -d "/Applications/$name.app" ]; then
      EDGE_APP="/Applications/$name.app"
      EDGE_CHANNEL=${entry##*:}
      return 0
    fi
  done
  return 1
}

EDGE_APP=""
EDGE_CHANNEL=""
HAVE_EDGE=1
if ! find_edge; then
  if command -v brew >/dev/null && ask "Microsoft Edge is not installed (needed for Edge's built-in model). Install Edge Dev with Homebrew?"; then
    brew install --cask microsoft-edge@dev
    find_edge || die "Edge Dev was installed but not found in /Applications"
  else
    warn "skipping Edge: Edge's built-in model will not be measured"
    HAVE_EDGE=0
  fi
fi
if [ "$HAVE_EDGE" = 1 ]; then
  EDGE_VERSION=$(defaults read "$EDGE_APP/Contents/Info" CFBundleShortVersionString 2>/dev/null || echo "?")
  echo "Edge: $EDGE_APP ($EDGE_CHANNEL, $EDGE_VERSION)"
  if [ "$EDGE_CHANNEL" = "msedge" ] || [ "$EDGE_CHANNEL" = "msedge-beta" ]; then
    warn "the Prompt API may only be in Edge Dev or Canary; if edge-builtin reports unavailable, install Edge Dev (brew install --cask microsoft-edge@dev)"
  fi
  export WAE_EDGE_CHANNEL="$EDGE_CHANNEL"
fi

if [ -z "$BROWSERS" ]; then
  BROWSERS="chrome,chrome-cpu,chrome-gemma4,chrome-gemma4-mtp"
  [ "$HAVE_EDGE" = 1 ] && BROWSERS="$BROWSERS,edge"
elif [ "$HAVE_EDGE" = 0 ] && [[ ",$BROWSERS," == *",edge,"* ]]; then
  # An explicit --browsers list can't include an Edge that isn't installed.
  KEEP=""
  IFS=',' read -ra ENTRIES <<< "$BROWSERS"
  for b in "${ENTRIES[@]}"; do [ "$b" = edge ] || KEEP="${KEEP:+$KEEP,}$b"; done
  BROWSERS="$KEEP"
  warn "Edge is not installed: running only $BROWSERS"
fi
[ -n "$BROWSERS" ] || die "no browsers left to run"

CHIP=$(sysctl -n machdep.cpu.brand_string 2>/dev/null | sed 's/^Apple //; s/ /-/g' | tr '[:upper:]' '[:lower:]')
CHIP=${CHIP:-mac}
DATE=$(date +%Y-%m-%d)
PROFILES="$HOME/.cache/web-ai-evals/profiles"
OUT=${OUT:-reports/$CHIP}
case "$OUT" in
  /*|..|../*|*/..|*/../*) die "--out takes a folder inside the repository, relative to it (the results are committed)" ;;
esac
RUN_FILE="$OUT/run.json"
# Where a --fresh run keeps the report it replaces until it finishes.
PREVIOUS="$OUT/run.json.previous"

# Tracked changes would end up mixed into the results commit. Changes in the report
# folder itself (left by an interrupted run) are expected: the run continues from them.
if [ -n "$(git status --porcelain --untracked-files=no -- . ":(exclude)$OUT")" ]; then
  die "the working tree has uncommitted changes; commit or stash them first"
fi

AMEND=0
if [ "$FRESH" = 1 ]; then
  # Moved aside, not deleted, until the new run has finished (git keeps it after that).
  [ -f "$RUN_FILE" ] && mv "$RUN_FILE" "$PREVIOUS"
elif [ -f "$RUN_FILE" ]; then
  AMEND=1
else
  # A fresh run that was interrupted left <runId>.json behind: continue it.
  PARTIAL=$(ls -t "$OUT"/*.json 2>/dev/null | grep -v '/run\.json$' | head -1 || true)
  if [ -n "$PARTIAL" ]; then
    mv "$PARTIAL" "$RUN_FILE"
    AMEND=1
  elif [ -f "$PREVIOUS" ]; then
    # A --fresh run stopped before it wrote anything: go back to the report it replaced.
    mv "$PREVIOUS" "$RUN_FILE"
    AMEND=1
  fi
fi
[ "$RERUN" = 1 ] && [ "$AMEND" = 0 ] && die "--rerun needs an existing $RUN_FILE"
if [ "$AMEND" = 1 ] && [ -n "$LIMIT" ]; then
  warn "--limit while amending $RUN_FILE: its cells would cover different examples; use --out for a quick pass"
  ask "Continue anyway?" || exit 1
fi

branch_exists() {
  git show-ref --verify --quiet "refs/heads/$1" || git ls-remote --exit-code --heads origin "$1" >/dev/null 2>&1
}
BASE="bench/$(basename "$OUT")-$DATE"
BRANCH="$BASE"
N=2
while branch_exists "$BRANCH" && [ "$(git branch --show-current)" != "$BRANCH" ]; do
  BRANCH="${BASE}-${N}"
  N=$((N + 1))
done
if [ "$AMEND" = 1 ]; then echo "Amending $RUN_FILE, branch $BRANCH"; else echo "Results go to $OUT, branch $BRANCH"; fi
git fetch --quiet origin main || warn "could not fetch origin/main"
if [ "$(git rev-list --count HEAD..origin/main 2>/dev/null || echo 0)" != 0 ]; then
  warn "this checkout is behind origin/main; consider 'git pull' first"
fi

# --- 2. Edge flag (once per machine) ----------------------------------------

if [[ ",$BROWSERS," == *",edge,"* ]]; then
  STATE="$PROFILES/edge/Local State"
  if ! grep -qi "prompt-api" "$STATE" 2>/dev/null; then
    say "Edge needs the Prompt API flag enabled (one time)"
    echo "$(basename "$EDGE_APP" .app) will open with the benchmark profile. In edge://flags:"
    echo "  1. Search for \"Prompt API\" and enable \"Prompt API for on-device language model\"."
    echo "  2. If there is an on-device model performance flag, set it to bypass the check."
    echo "  3. Click Restart, then quit Edge (Cmd+Q)."
    mkdir -p "$PROFILES/edge"
    open -na "$EDGE_APP" --args --user-data-dir="$PROFILES/edge" "edge://flags/?search=prompt%20api"
    read -r -p "Press Enter once you have enabled the flag and quit Edge..."
    grep -qi "prompt-api" "$STATE" 2>/dev/null || warn "the flag was not found in the profile; edge-builtin may report unavailable"
  fi
fi

# --- 3. Build, doctor, run --------------------------------------------------

say "Installing and building"
pnpm install --frozen-lockfile
pnpm build

mkdir -p "$OUT"
export WAE_BROWSERS="$BROWSERS"
[ -n "$LIMIT" ] && export WAE_LIMIT="$LIMIT"
# Run files go straight into the report folder, so an interrupted run continues from there.
export WAE_OUT_DIR="$PWD/$OUT"
# The browsers in WAE_BROWSERS are the configured ones; an explicit --browsers also leaves
# out the native references (browser ids node and bun) unless it names them.
# Rerunning the script continues: the cells already in the folder are kept.
again() {
  local cmd="scripts/run-mac-benchmarks.sh"
  [ "$OUT" != "reports/$CHIP" ] && cmd+=" --out $(printf '%q' "$OUT")"
  [ "$BROWSERS_GIVEN" = 1 ] && cmd+=" --browsers $BROWSERS"
  [ -n "$BACKENDS" ] && cmd+=" --backends $BACKENDS"
  [ -n "$SUITES" ] && cmd+=" --suites $SUITES"
  [ -n "$LIMIT" ] && cmd+=" --limit $(printf '%q' "$LIMIT")"
  # An interrupted --rerun still has old results in the cells it didn't reach.
  [ "$RERUN" = 1 ] && cmd+=" --rerun"
  printf '%s' "$cmd"
}
interrupted() {
  printf '\nInterrupted. Continue with:\n  %s\n' "$(again)"
  exit 130
}
trap interrupted INT TERM

say "doctor (also saved to $OUT/doctor.txt)"
pnpm -s wae doctor --config showcase.config.ts 2>&1 | tee "$OUT/doctor.txt"

say "Running the showcase (log: $OUT/run.log). The first run downloads several GB of models."
RUN_ARGS=(--config showcase.config.ts --require-latest --no-report)
[ "$BROWSERS_GIVEN" = 1 ] && RUN_ARGS+=(--browsers "$BROWSERS")
[ -n "$BACKENDS" ] && RUN_ARGS+=(--backends "$BACKENDS")
[ -n "$SUITES" ] && RUN_ARGS+=(--suites "$SUITES")
if [ "$AMEND" = 1 ]; then
  RUN_ARGS+=(--resume "$RUN_FILE")
  if [ "$RERUN" = 1 ]; then RUN_ARGS+=(--rerun); else RUN_ARGS+=(--retry); fi
fi
set +e
pnpm -s wae run "${RUN_ARGS[@]}" 2>&1 | tee "$OUT/run.log"
STATUS=${PIPESTATUS[0]}
set -e
if [ "$STATUS" = 3 ]; then
  die "a browser channel is a major version behind its latest release. Update it (chrome://settings/help or edge://settings/help) and continue with: $(again)"
fi
RESULTS=$(grep -Eo 'results: .*\.json' "$OUT/run.log" | tail -1 | sed 's/^results: //')
if [ -z "$RESULTS" ] || [ ! -f "$RESULTS" ]; then
  die "the run stopped early (exit $STATUS); see $OUT/run.log. Continue it with: $(again)"
fi
CELLS=$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).cells.length' "$RESULTS")
if [ "$CELLS" = 0 ] && [ "$AMEND" = 0 ]; then
  # Nothing was measured (e.g. no browser launched): keep the report this run was to replace.
  rm -f "$RESULTS"
  [ -f "$PREVIOUS" ] && mv "$PREVIOUS" "$RUN_FILE"
  die "the run measured nothing (exit $STATUS); see $OUT/run.log. Any previous report is unchanged"
fi
[ "$RESULTS" -ef "$RUN_FILE" ] || mv "$RESULTS" "$RUN_FILE"
rm -f "$PREVIOUS"
[ "$STATUS" = 4 ] && warn "a browser failed to launch, so its rows are missing (see the warnings at the end of $OUT/run.log). Fix it and add them with: $(again)"
KEPT=$(node -p '(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).notes ?? []).filter((n) => n.startsWith("kept previous result for ")).length' "$RUN_FILE")
[ "$KEPT" != 0 ] && warn "$KEPT cell(s) kept previous results because their retry failed (recorded in $RUN_FILE notes). Retry them with: $(again)"

# --- 4. Reports and commit --------------------------------------------------

# Drop the one-off triage prompt-drift note once every triage cell shares one recorded prompt.
node -e '
const fs = require("fs");
const file = process.argv[1];
const run = JSON.parse(fs.readFileSync(file, "utf8"));
if (Array.isArray(run.notes) && run.notes.some((n) => n.startsWith("Triage prompt note:"))) {
  const triage = (run.cells ?? []).filter((c) => c.dataset?.id === "triage");
  const allRecorded = triage.length > 0 && triage.every((c) => typeof c.task?.prompt === "string" && c.task.prompt.length > 0);
  const noKeptTriage = !run.notes.some((n) => n.startsWith("kept previous result for triage/"));
  if (allRecorded && noKeptTriage && new Set(triage.map((c) => c.task.prompt)).size === 1) {
    run.notes = run.notes.filter((n) => !n.startsWith("Triage prompt note:"));
    if (run.notes.length === 0) delete run.notes;
    const tmp = `${file}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(run, null, 2));
    fs.renameSync(tmp, file);
  }
}
' "$RUN_FILE"

say "Building the report"
TITLE="Built-in AI vs in-page models ($(sysctl -n machdep.cpu.brand_string 2>/dev/null || echo Mac))"
pnpm -s wae report "$OUT/run.json" --out "$OUT/index.html" --title "$TITLE"
pnpm -s wae report "$OUT/run.json" --markdown --out "$OUT/summary.md"
# What Multi-Token Prediction changes: the same Gemma 4 backends without and with MTP.
if grep -q '/chrome-gemma4"' "$RUN_FILE" && grep -q '/chrome-gemma4-mtp"' "$RUN_FILE"; then
  pnpm -s wae diff "$OUT/run.json" --browsers chrome-gemma4:chrome-gemma4-mtp --out "$OUT/mtp.html" --title "Gemma 4 without vs with Multi-Token Prediction" > "$OUT/mtp.md" || warn "the MTP comparison failed"
fi

if git show-ref --verify --quiet "refs/heads/$BRANCH"; then
  git checkout "$BRANCH"
else
  git checkout -b "$BRANCH"
fi
git add "$OUT"
if [ "$AMEND" = 1 ]; then
  git commit -m "Update the ${CHIP} showcase results (${DATE})"
else
  git commit -m "Add showcase results from ${CHIP} (${DATE})"
fi

say "Done"
cat "$OUT/summary.md" | head -60
echo
echo "Results are committed on branch $BRANCH. Push them with:"
echo
echo "  git push -u origin $BRANCH"
echo
echo "then open a pull request."
