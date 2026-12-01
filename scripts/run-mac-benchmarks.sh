#!/usr/bin/env bash
#
# Run the showcase benchmarks on an Apple silicon Mac and commit the results
# for you to push.
#
#   scripts/run-mac-benchmarks.sh               # everything, full suites
#   scripts/run-mac-benchmarks.sh --limit 20    # quick pass: first 20 examples per suite
#   scripts/run-mac-benchmarks.sh --browsers chrome,edge
#   scripts/run-mac-benchmarks.sh --resume reports/<dir>/<runId>.json   # continue an interrupted run (the script prints the command)
#
# What it does:
#   1. Checks Node 24+, pnpm, Google Chrome, and Microsoft Edge (any channel,
#      preferring Dev or Canary; offers to install Edge Dev with Homebrew).
#   2. Once per machine: opens Edge so you can turn on the Prompt API flag
#      for Phi-4-mini in the benchmark profile.
#   3. Builds the project, runs `doctor`, then runs showcase.config.ts with
#      --require-latest (a Chrome a major version behind is skipped).
#   4. Writes reports/<date>-<chip>/ (run.json, index.html, summary.md, mtp.html,
#      doctor.txt, run.log) and commits it on a new branch bench/<date>-<chip>.
#
# It never pushes: run the `git push` it prints at the end.
set -euo pipefail

cd "$(dirname "$0")/.."

LIMIT=""
BROWSERS=""
RESUME=""
while [ $# -gt 0 ]; do
  case "$1" in
    --limit) LIMIT="$2"; shift 2 ;;
    --browsers) BROWSERS="$2"; shift 2 ;;
    --resume) RESUME="$2"; shift 2 ;;
    -h|--help) sed -n '2,22p' "$0"; exit 0 ;;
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

# Edge: any installed channel, preferring Dev and Canary, where the Prompt API (Phi-4-mini)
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
  if command -v brew >/dev/null && ask "Microsoft Edge is not installed (needed for Phi-4-mini). Install Edge Dev with Homebrew?"; then
    brew install --cask microsoft-edge@dev
    find_edge || die "Edge Dev was installed but not found in /Applications"
  else
    warn "skipping Edge: Phi-4-mini will not be measured"
    HAVE_EDGE=0
  fi
fi
if [ "$HAVE_EDGE" = 1 ]; then
  EDGE_VERSION=$(defaults read "$EDGE_APP/Contents/Info" CFBundleShortVersionString 2>/dev/null || echo "?")
  echo "Edge: $EDGE_APP ($EDGE_CHANNEL, $EDGE_VERSION)"
  if [ "$EDGE_CHANNEL" = "msedge" ] || [ "$EDGE_CHANNEL" = "msedge-beta" ]; then
    warn "the Prompt API may only be in Edge Dev or Canary; if Phi-4-mini reports unavailable, install Edge Dev (brew install --cask microsoft-edge@dev)"
  fi
  export WAE_EDGE_CHANNEL="$EDGE_CHANNEL"
fi

if [ -z "$BROWSERS" ]; then
  BROWSERS="chrome,chrome-gemma4,chrome-gemma4-mtp"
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

# Tracked changes would end up mixed into the results commit; untracked files (e.g. the
# report folder of an interrupted run) don't, so they don't block the run. When resuming,
# changes to that run's own folder (left by an interrupted resume) are expected too.
CLEAN_PATHS=(-- .)
[ -n "$RESUME" ] && CLEAN_PATHS+=(":(exclude)$(dirname "$RESUME")")
if [ -n "$(git status --porcelain --untracked-files=no "${CLEAN_PATHS[@]}")" ]; then
  die "the working tree has uncommitted changes; commit or stash them first"
fi

branch_exists() {
  git show-ref --verify --quiet "refs/heads/$1" || git ls-remote --exit-code --heads origin "$1" >/dev/null 2>&1
}
if [ -n "$RESUME" ]; then
  # Resume into the run's own folder; its branch is created at the end if it doesn't exist yet.
  OUT=$(dirname "$RESUME")
  BRANCH="bench/$(basename "$OUT")"
else
  # A second run on the same day (e.g. a full run after --limit 20) gets its own folder and branch.
  BASE="${DATE}-${CHIP}"
  NAME="$BASE"
  N=2
  while [ -e "reports/$NAME" ] || branch_exists "bench/$NAME"; do
    NAME="${BASE}-${N}"
    N=$((N + 1))
  done
  OUT="reports/$NAME"
  BRANCH="bench/$NAME"
fi
echo "Results go to $OUT, branch $BRANCH"
git fetch --quiet origin main || warn "could not fetch origin/main"
if [ "$(git rev-list --count HEAD..origin/main 2>/dev/null || echo 0)" != 0 ]; then
  warn "this checkout is behind origin/main; consider 'git pull' first"
fi

# --- 2. Edge flag (once per machine) ----------------------------------------

if [[ ",$BROWSERS," == *",edge,"* ]]; then
  STATE="$PROFILES/edge/Local State"
  if ! grep -qi "prompt-api" "$STATE" 2>/dev/null; then
    say "Edge needs the Prompt API flag for Phi-4-mini (one time)"
    echo "$(basename "$EDGE_APP" .app) will open with the benchmark profile. In edge://flags:"
    echo "  1. Search for \"Prompt API\" and enable \"Prompt API for Phi mini\"."
    echo "  2. If there is an on-device model performance flag, set it to bypass the check."
    echo "  3. Click Restart, then quit Edge (Cmd+Q)."
    mkdir -p "$PROFILES/edge"
    open -na "$EDGE_APP" --args --user-data-dir="$PROFILES/edge" "edge://flags/?search=prompt%20api"
    read -r -p "Press Enter once you have enabled the flag and quit Edge..."
    grep -qi "prompt-api" "$STATE" 2>/dev/null || warn "the flag was not found in the profile; Phi-4-mini may report unavailable"
  fi
fi

# --- 3. Build, doctor, run --------------------------------------------------

say "Installing and building"
pnpm install --frozen-lockfile
pnpm build

mkdir -p "$OUT"
export WAE_BROWSERS="$BROWSERS"
[ -n "$LIMIT" ] && export WAE_LIMIT="$LIMIT"
# The run file is written straight into the report folder, so an interrupted run resumes from there.
export WAE_OUT_DIR="$PWD/$OUT"
# The command that continues this run: same browsers and --limit, with a shell-quoted path.
resume_cmd() {
  local cmd
  cmd="scripts/run-mac-benchmarks.sh --resume $(printf '%q' "$1") --browsers $BROWSERS"
  [ -n "$LIMIT" ] && cmd+=" --limit $(printf '%q' "$LIMIT")"
  printf '%s' "$cmd"
}
resume_hint() {
  local partial
  partial=$(ls -t "$OUT"/*.json 2>/dev/null | grep -v '/run\.json$' | head -1 || true)
  [ -n "$partial" ] && printf '\nInterrupted. Continue with:\n  %s\n' "$(resume_cmd "$partial")"
  exit 130
}
trap resume_hint INT TERM

say "doctor (also saved to $OUT/doctor.txt)"
pnpm -s wae doctor --config showcase.config.ts 2>&1 | tee "$OUT/doctor.txt"

say "Running the showcase (log: $OUT/run.log). The first run downloads several GB of models."
RUN_ARGS=(--config showcase.config.ts --require-latest --no-report)
[ -n "$RESUME" ] && RUN_ARGS+=(--resume "$RESUME")
set +e
pnpm -s wae run "${RUN_ARGS[@]}" 2>&1 | tee "$OUT/run.log"
STATUS=${PIPESTATUS[0]}
set -e
PARTIAL=$(ls -t "$OUT"/*.json 2>/dev/null | grep -v '/run\.json$' | head -1 || true)
if [ "$STATUS" = 3 ]; then
  die "a Chrome channel is a major version behind its latest release. Update it (chrome://settings/help) and run this again."
fi
RESULTS=$(grep -Eo 'results: .*\.json' "$OUT/run.log" | tail -1 | sed 's/^results: //')
if [ -z "$RESULTS" ] || [ ! -f "$RESULTS" ]; then
  [ -n "$PARTIAL" ] && die "the run stopped early (exit $STATUS). Continue it with: $(resume_cmd "$PARTIAL")"
  die "the run did not write a results file (exit $STATUS); see $OUT/run.log"
fi
[ "$RESULTS" -ef "$OUT/run.json" ] || mv "$RESULTS" "$OUT/run.json"
[ "$STATUS" = 4 ] && warn "a browser failed to launch, so its rows are missing (see the warnings at the end of $OUT/run.log). Fix it and add them with: $(resume_cmd "$OUT/run.json")"

# --- 4. Reports and commit --------------------------------------------------

say "Building the report"
TITLE="Built-in AI vs in-page models ($(sysctl -n machdep.cpu.brand_string 2>/dev/null || echo Mac), ${DATE})"
pnpm -s wae report "$OUT/run.json" --out "$OUT/index.html" --title "$TITLE"
pnpm -s wae report "$OUT/run.json" --markdown --out "$OUT/summary.md"
# What Multi-Token Prediction changes: the same Gemma 4 backends without and with MTP.
if [[ ",$BROWSERS," == *",chrome-gemma4,"* && ",$BROWSERS," == *",chrome-gemma4-mtp,"* ]]; then
  pnpm -s wae diff "$OUT/run.json" --browsers chrome-gemma4:chrome-gemma4-mtp --out "$OUT/mtp.html" --title "Gemma 4 without vs with Multi-Token Prediction" > "$OUT/mtp.md" || warn "the MTP comparison failed"
fi

if git show-ref --verify --quiet "refs/heads/$BRANCH"; then
  git checkout "$BRANCH"
else
  git checkout -b "$BRANCH"
fi
git add "$OUT"
git commit -m "Add showcase results from ${CHIP} (${DATE})"

say "Done"
cat "$OUT/summary.md" | head -60
echo
echo "Results are committed on branch $BRANCH. Push them with:"
echo
echo "  git push -u origin $BRANCH"
echo
echo "then open a pull request (or tell Claude the branch name)."
