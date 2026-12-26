#!/bin/bash
# Temporary, for K-265: a quarter of the 200 runs of each test, with their real limits, while the whole suite runs beside them again and again.
# The serve test takes a minute, so two of its runs go side by side.
export PLAIN=1
log=$PWD/k265-suite.log
(
  trap 'kill $(jobs -p); exit' TERM
  while :; do
    node --test --test-concurrency=2 --test-timeout=15000 --test-force-exit --import tsx --import ./test/wholeReport.ts test/*.test.ts > "$log" 2>&1 &
    wait $!
    echo "the suite beside it ended at ${SECONDS}s: $(grep -E '^ℹ (pass|fail|cancelled|skipped) ' "$log" | tr -d 'ℹ' | tr '\n' ' ')"
    sed -n '/failing tests/,$p' "$log" | grep -E -A9 '^(test at|✖ )' | cut -c1-200 | head -60
  done
) &
suite=$!
for part in '25 serve' '25 serve' '50 stop plugin d199'; do
  read -r times targets <<< "$part"
  OUT=$(mktemp -d) TIMES=$times .github/k265/run.sh 99999 $targets & parts="$parts $!"
done
bad=0
for part in $parts; do wait "$part" || bad=1; done
kill $suite
[ $bad = 0 ]
