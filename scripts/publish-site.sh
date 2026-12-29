#!/usr/bin/env bash
# Builds the website version and puts it on the gh-pages branch, which GitHub Pages serves.
set -euo pipefail
cd "$(dirname "$0")/.."
npm run -s build:hosted
work="$(mktemp -d)"
trap 'git worktree remove --force "$work/site" 2>/dev/null || true; rm -rf "$work"' EXIT
if git fetch -q origin gh-pages 2>/dev/null; then
  git worktree add -q -B gh-pages "$work/site" origin/gh-pages
else
  git worktree add -q --orphan -b gh-pages "$work/site"
fi
find "$work/site" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
cp -R dist-cloud/. "$work/site/"
git -C "$work/site" add -A
if git -C "$work/site" diff --cached --quiet; then echo "Nothing new to publish."; exit 0; fi
git -C "$work/site" commit -qm "${1:-Publish website from $(git rev-parse --short HEAD)}"
git -C "$work/site" push -q origin gh-pages
echo "Published."
