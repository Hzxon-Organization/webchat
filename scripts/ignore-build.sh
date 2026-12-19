#!/bin/sh
if [ -n "${PREVIOUS_SHA:-}" ] &&
  git diff --quiet "$PREVIOUS_SHA" HEAD -- . ':!docs' ':!test' ':!.github' ':!scripts' ':!deploy' ':!agent' ':!*.md' 2>/dev/null; then
  exit 0
fi
exit 1
