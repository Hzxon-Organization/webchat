#!/bin/bash
# Temporary, for K-195: alone.sh <label> <times> [trace]. Runs the sleep test alone and counts how its suite ends.
export ELECTRON_RUN_AS_NODE=1 TRACE_FILE=$PWD/who.txt
extra=(); [ -n "$3" ] && extra=(--import ./.github/k195/who.mjs)
ok=0; empty=0; again=0; other=0
for i in $(seq "$2"); do
  : > "$TRACE_FILE"
  if desktop/node_modules/.bin/electron --test --test-concurrency=3 --test-timeout=15000 --test-force-exit --import tsx --import ./test/wholeReport.ts "${extra[@]}" --test-name-pattern "sleeps on its owner" test/agent.test.ts > run.log 2>&1 && grep -q '✔ sleeps on its owner' run.log; then ok=$((ok + 1)); continue; fi
  if grep -q '^  \[Error: ENOTEMPTY' run.log; then empty=$((empty + 1)); elif grep -q 'nothing makes the folder again' run.log; then again=$((again + 1)); else other=$((other + 1)); fi
  echo "$1, run $i failed:"; grep -m3 -E '^  \[Error|AssertionError|^✖ [^f]' run.log | cut -c1-200
  [ -n "$3" ] && grep -E 'goToSleep\(\) (begins|ends)|REMOVAL| during | after ' "$TRACE_FILE" | cut -c1-200
  [ -z "$3" ] && sed -n '/failing tests/,$p' run.log | grep -v webchat-usage | sed -n 3,20p | cut -c1-200
done
echo "RESULT $1: $ok of $2 passed, $empty failed with ENOTEMPTY, $again because the folder came back, $other for another reason"
[ "$ok" = "$2" ]
