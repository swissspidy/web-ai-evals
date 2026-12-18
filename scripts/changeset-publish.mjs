#!/usr/bin/env node
// The release workflow's publish script: runs `changeset publish`, which stages the
// release on npm (stagedPublishing in .changeset/config.json).
//
// A version stays off the registry until a maintainer approves it, so every push to
// main before that tries to stage it again, and npm answers 409 "Cannot stage
// previously published version". changesets is meant to skip that, but it only
// recognizes the error code E409, and pnpm 12 reports ERR_PNPM_FAILED_TO_PUBLISH (or
// no JSON at all). The run then fails although nothing is wrong. This script lets it
// pass when the 409 is the only failure. Any other failure still fails the run.
//
// CHANGESETS_OUTPUT, which changesets/action reads to create tags and releases, is
// passed through in the environment.

import { spawn } from "node:child_process";

const STAGE_CONFLICT = "Cannot stage previously published version";
const FAILURES_HEADER = "Some packages failed to publish:";

const child = spawn("pnpm", ["exec", "changeset", "publish"], {
  stdio: ["inherit", "pipe", "pipe"],
});

let output = "";
child.stdout.on("data", (chunk) => {
  output += chunk;
  process.stdout.write(chunk);
});
child.stderr.on("data", (chunk) => {
  output += chunk;
  process.stderr.write(chunk);
});

const exitCode = await new Promise((resolve, reject) => {
  child.on("error", reject);
  child.on("close", (code, signal) => resolve(code ?? (signal ? 1 : 0)));
});

if (exitCode !== 0 && onlyStageConflicts(output)) {
  console.log(
    "\nThe version is already staged and waits for approval on npmjs.com. Nothing to do.",
  );
  process.exit(0);
}
process.exit(exitCode);

// changesets lists each failed package as an unindented `name@version` line, followed
// by indented `└ ...` lines with its error. In CI the lines have no prefix; in a
// terminal, @clack/prompts may put its `│  ` guide in front of each one, so strip it.
function onlyStageConflicts(text) {
  const plain = text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
  const start = plain.indexOf(FAILURES_HEADER);
  if (start === -1) return false;

  const failures = [];
  for (const rawLine of plain.slice(start + FAILURES_HEADER.length).split("\n")) {
    const line = rawLine.replace(/^[│■◆▲●◇] {1,2}/, "");
    if (/^[^\s└│].*@\d/.test(line) && !line.startsWith("🦋")) {
      failures.push({ name: line.trim(), details: "" });
    } else if (failures.length > 0) {
      failures.at(-1).details += `${line}\n`;
    }
  }
  return (
    failures.length > 0 && failures.every((failure) => failure.details.includes(STAGE_CONFLICT))
  );
}
