#!/bin/bash
# Temporary, for K-193: run.sh <times> [seconds] runs the one test that many times, or until the seconds are over.
# SUITE=1 runs the rest of the suite beside it, again and again. Exits 1 when a run failed.
export TRACE_FILE=${TRACE_FILE:-$PWD/k193-trace.txt} HOLD=${HOLD:-0} LOG=${LOG:-$PWD/k193-run.log}
name="runs a card with Codex through the socket to a draft.*R-129\)$|Antigravity's question waits"
if [ -n "$SUITE" ]; then
  (
    trap 'kill $(jobs -p); exit' TERM
    while :; do
      node --test --test-concurrency=3 --test-timeout=15000 --test-force-exit --import tsx --import ./test/wholeReport.ts $(ls test/*.test.ts | grep -v '/agent\.test\.ts') > k193-suite.log 2>&1 &
      wait $!
      echo "the rest of the suite ended: $(grep -E '^ℹ (pass|fail) ' k193-suite.log | tr -d 'ℹ' | tr '\n' ' ')"
      grep '^ *✖' k193-suite.log | sort -u | head -5
    done
  ) &
  suite=$!
fi
bad=0
runs=0
: > "$TRACE_FILE.all"
while [ $runs -lt "$1" ] && [ $SECONDS -lt "${2:-999999}" ]; do
  runs=$((runs + 1))
  : > "$TRACE_FILE"
  node --test --test-force-exit --test-timeout=600000 --import tsx --import ./.github/k193/trace.mjs --test-name-pattern "$name" test/agent.test.ts > "$LOG" 2>&1
  code=$?
  passed=$(grep -c "✔ Antigravity's question waits" "$LOG")
  if [ $code = 0 ] && [ "$passed" = 1 ]; then said=pass; else said=FAIL; bad=$((bad + 1)); fi
  echo "$runs $said after ${SECONDS}s, stops $(wc -l < "$TRACE_FILE"), the last: $(tail -1 "$TRACE_FILE")"
  if [ $said = FAIL ] && [ $bad -le 5 ]; then sed -n '/failing tests/,$p' "$LOG" | head -40; fi
  cat "$TRACE_FILE" >> "$TRACE_FILE.all"
done
[ -n "$suite" ] && kill $suite
awk -F', ' '{ l = s = ""
  for (i = 1; i <= NF; i++) { split($i, a, " "); if ($i ~ /^looked/) l = a[2]; if ($i ~ /^Stopped\. stored/) s = a[3] }
  if ($0 ~ /first look misses it/) missed++
  if (l != "" && s != "") { d = s - l; n++; if (d > 0) late++; if (n == 1 || d > max) max = d } }
  END { print NR " stops: the first look missed the line in " missed + 0 ", it was stored after that look in " late + 0 ", at most " max " ms after" }' "$TRACE_FILE.all"
echo "$runs runs, $bad failed"
[ $bad = 0 ]
