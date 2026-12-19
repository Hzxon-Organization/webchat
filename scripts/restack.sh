#!/bin/sh
set -eu
parent=${1:?usage: scripts/restack.sh <parent-branch-or-commit>}
tip=$(git rev-parse --verify --quiet "$parent^{commit}") ||
  { echo "No commit for '$parent'. Pass the parent's last commit; 'git log --oneline' on this branch shows it." >&2; exit 1; }
git fetch -q origin main
git rebase --onto origin/main "$tip"
