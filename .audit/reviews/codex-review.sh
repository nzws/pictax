#!/bin/sh
# usage: codex-review.sh <base-sha> <out-file> <focus text>
set -eu
base="$1"; out="$2"; focus="$3"
cd "$(git rev-parse --show-toplevel)"
# stdin from /dev/null: codex exec reads piped stdin to EOF and hangs on a never-closed pipe.
# perl alarm caps a run at 15 minutes.
perl -e 'alarm 900; exec @ARGV' codex exec -s read-only -o "$out" "You are reviewing code in this repository. Run \`git diff $base..HEAD\` and \`git log --oneline $base..HEAD\` to see the change, and read surrounding files as needed. Do not modify any files.

Context: pictax, a Tauri 2 + React + Rust + SQLite macOS app; spec in docs/instagram_photo_workflow_spec.md, design in docs/architecture.md, rules in AGENTS.md.

Focus: $focus

Report only real problems, ranked most severe first. For each: severity (high/medium/low), file:line, the concrete failure scenario (inputs/state -> wrong outcome), and a suggested fix. Skip style nits that lint already enforces. If nothing is wrong, say so plainly." </dev/null >/dev/null 2>&1
