#!/bin/bash
# Temporary, for K-219: run.sh <times> [seconds] runs the test of an image that many times in a row, or until the seconds are over.
# SUITE=<n> runs the whole suite beside it, <n> files at once, again and again. HOGS=<n> adds that many busy loops.
# PLAIN=1 runs the test without the trace. LIMIT is the run's --test-timeout. Exits 1 when the test of an image failed; another test's failure is only named.
out=${OUT:-$PWD/k219-out}
mkdir -p "$out"
export TRACE_FILE=$out/trace.txt
for _ in $(seq ${HOGS:-0}); do (while :; do :; done) & hogs="$hogs $!"; done
if [ -n "$SUITE" ]; then
  (
    trap 'kill $(jobs -p); exit' TERM
    while :; do
      TRACE_FILE= node --test --test-concurrency="$SUITE" --test-timeout=15000 --test-force-exit --import tsx --import ./test/wholeReport.ts test/*.test.ts > "$out/suite.log" 2>&1 &
      wait $!
      echo "the suite beside it ended after ${SECONDS}s: $(grep -E '^ℹ (pass|fail|cancelled) ' "$out/suite.log" | tr -d 'ℹ' | tr '\n' ' ')$(grep -E '^✖ ' "$out/suite.log" | sort -u | cut -c1-120 | head -5)"
    done
  ) &
  suite=$!
fi
only=(--test-name-pattern "runs a card with Codex through the socket to a draft|an image sent mid-turn")
[ -z "$PLAIN" ] && trace='--import ./.github/k219/trace.mjs'
bad=0 runs=0
while [ $runs -lt "$1" ] && [ $SECONDS -lt "${2:-999999}" ]; do
  runs=$((runs + 1))
  : > "$TRACE_FILE"
  began=$SECONDS
  node --test --test-timeout="${LIMIT:-15000}" --test-force-exit --import tsx --import ./test/wholeReport.ts $trace "${only[@]}" test/agent.test.ts > "$out/run.log" 2>&1
  line=$(grep -m1 -E '(✔|✖) an image sent mid-turn' "$out/run.log")
  other=$(sed '/failing tests/,$d' "$out/run.log" | grep -oE "(✔|✖) (runs a card with Codex|Antigravity's question).*" | sed -E 's/^(.) (.{14}).*\(([0-9]+)[0-9.]*ms\)$/\1 \2 \3 ms/' | paste -sd, -)
  if [[ $line == *✔* ]]; then said=pass; else said=FAIL; bad=$((bad + 1)); cp "$TRACE_FILE" "$out/fail-$runs.trace"; cp "$out/run.log" "$out/fail-$runs.log"; fi
  echo "$runs $said at ${SECONDS}s, the file $((SECONDS - began))s, the test $(grep -oE '\([0-9.]+ms\)$' <<< "$line"), $other, turns $(node .github/k219/turns.mjs "$TRACE_FILE")"
  cat "$TRACE_FILE" >> "$out/all.txt"
  if [ $said = FAIL ] && [ $bad -le 2 ]; then sed -n '/failing tests/,$p' "$out/run.log" | grep -v webchat-usage | grep -E -A32 "✖ (an image sent|Antigravity's question)" | cut -c1-200; tail -4 "$TRACE_FILE" | cut -c1-160; fi
  if [ $said = pass ] && [[ $other == *✖* ]]; then sed -n '/failing tests/,$p' "$out/run.log" | grep -v webchat-usage | grep -A24 "✖ Antigravity's question" | cut -c1-200; fi
done
[ -n "$suite$hogs" ] && kill $suite $hogs
echo "$runs runs, $bad failed"
[ $bad = 0 ]
