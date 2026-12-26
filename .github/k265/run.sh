#!/bin/bash
# Temporary, for K-265: run.sh <seconds> <target>... runs each target in turn, again and again, until the seconds are over.
# HOGS=<n> adds busy loops. SUITE=<n> runs the whole suite beside it, <n> files at once. LIMIT is the run's --test-timeout. TIMES=<n> stops after that many rounds.
# LONG=1 gives every test limit in the files below 900 seconds, so only a hang meets one. SLOW=<ms> is when a run counts as worth its trace.
out=${OUT:-$PWD/k265-out}
mkdir -p "$out"
export TRACE_FILE=$out/trace.txt
seconds=$1; shift
if [ -n "$LONG" ]; then sed -i.bak -E 's/timeout: [0-9_]+ \}/timeout: 900_000 }/' test/agentRunner.ts test/agentServe.ts test/bots.test.ts test/agentHarness.test.ts; fi
for _ in $(seq "${HOGS:-0}"); do [ "${HOGS:-0}" = 0 ] || { (while :; do :; done) & hogs="$hogs $!"; }; done
if [ -n "$SUITE" ]; then
  (
    trap 'kill $(jobs -p); exit' TERM
    while :; do
      node --test --test-concurrency="$SUITE" --test-timeout=15000 --test-force-exit --import tsx --import ./test/wholeReport.ts test/*.test.ts > "$out/suite.log" 2>&1 &
      wait $!
      echo "the suite beside it ended at ${SECONDS}s: $(grep -E '^ℹ (pass|fail|cancelled|skipped) ' "$out/suite.log" | tr -d 'ℹ' | tr '\n' ' ')$(grep -E '^✖ ' "$out/suite.log" | sort -u | cut -c1-110 | head -8 | paste -sd';' -)"
      sed -n '/failing tests/,$p' "$out/suite.log" | grep -E -A9 '^(test at|✖ )' | cut -c1-200 | head -60
    done
  ) &
  suite=$!
fi
bad=0 round=0
while [ $SECONDS -lt "$seconds" ] && [ $round -lt "${TIMES:-999999}" ]; do
  round=$((round + 1))
  for target in "$@"; do
    case $target in
      stop) file=agentHarness only='Stop interrupts a conversation' ;;
      plugin) file=bots only='Plugin sets AGENT_LEVEL.bots' ;;
      d199) file=agent only='sends its owner one fresh setup state' ;;
      serve) file=agent.serve only='serves every folder' ;;
      r132) file=agent only="runs a card with Codex through the socket to a draft|Antigravity's question waits" ;;
      agent) file=agent only='.' ;;
      cards) file=bots only='a bot looks cards up' ;;
    esac
    : > "$TRACE_FILE"
    began=$SECONDS
    node --test --test-timeout="${LIMIT:-15000}" --test-force-exit --import tsx --import ./test/wholeReport.ts $([ -z "$PLAIN" ] && echo --import ./.github/k265/trace.mjs) --test-name-pattern "$only" "test/$file.test.ts" > "$out/run.log" 2>&1
    code=$?
    times=$(sed '/failing tests/,$d' "$out/run.log" | grep -oE "(✔|✖) (Stop interrupts|Plugin sets|a turn that changes|serves every|Antigravity's question|an image sent|a bot looks|agent client).*" | sed -E 's/^(.) (.{12}).*\(([0-9]+)[0-9.]*ms\).*$/\1 \2 \3 ms/' | paste -sd, -)
    said=pass; [ $code = 0 ] || { said=FAIL; bad=$((bad + 1)); }
    echo "$round $target $said at ${SECONDS}s, the file $((SECONDS - began))s: $times"
    if [ $said = FAIL ]; then sed -n '/failing tests/,$p' "$out/run.log" | grep -v 'webchat-usage' | grep -E -A14 '✖ ' | cut -c1-220 | head -40; fi
    if [ -z "$PLAIN" ]; then node .github/k265/gaps.mjs "$TRACE_FILE" "${GAPS:-4}"; fi
  done
done
kill $suite $hogs 2>/dev/null
echo "$round rounds, $bad failed"
[ $bad = 0 ]
