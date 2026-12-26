#!/bin/bash
# Temporary, for K-195: run.sh whole|serve|sleep <times>. Exits 1 when an agent suite failed.
export ELECTRON_RUN_AS_NODE=1 TRACE_FILE=$PWD/trace.txt
bad=0
for i in $(seq "$2"); do
  : > "$TRACE_FILE"
  common=(desktop/node_modules/.bin/electron --test --test-concurrency=3 --test-timeout=15000 --test-force-exit --import tsx --import ./test/wholeReport.ts --import ./.github/k195/trace.mjs)
  want=1
  case $1 in
    whole) want=2; WEBCHAT_BUILT_AGENT=dist/agent/webchat-agent "${common[@]}" $(grep -lE "from '(\.\./agent/|\./agentSuite)" test/*.test.ts) > run.log 2>&1 ;;
    serve) POLL_MS=5 "${common[@]}" test/agent.serve.test.ts > run.log 2>&1 ;;
    sleep) POLL_MS=1 "${common[@]}" --test-name-pattern 'sleeps on its owner|shows offline while no runner' test/agent.test.ts > run.log 2>&1 ;;
  esac
  code=$?
  passed=$(grep -c '^✔ agent client (R-027)' run.log)
  echo "$1 $i: exit $code, agent suites passed $passed of $want, ENOTEMPTY $(grep -c '^  \[Error: ENOTEMPTY' run.log), tries during a removal $(grep -c 'lock during' "$TRACE_FILE"), $(grep -E '^ℹ (pass|fail) ' run.log | tr -d 'ℹ' | tr '\n' ' ')"
  if [ $code != 0 ] || [ "$passed" != "$want" ]; then sed -n '/failing tests/,$p' run.log | grep -v webchat-usage | head -60; fi
  if [ "$1" != whole ] || [ $code != 0 ] || [ "$2" = 1 ]; then cat "$TRACE_FILE"; fi
  [ "$passed" = "$want" ] || bad=1
done
exit $bad
