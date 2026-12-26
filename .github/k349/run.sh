#!/bin/bash
# Temporary, for K-349: run.sh <times> repeats the one test in Node and in Electron, with the whole suite again and again beside both.
# A second test follows, as one does in the whole suite: the suite's folder is removed right after the last test, and K-195 fails that.
name="sleeps on its owner's word, whichever process serves|is the whole agent in one process"
beside() {
  while [ ! -e k349-done ]; do
    node --test --test-concurrency=3 --test-timeout=15000 --test-force-exit --import tsx --import ./test/wholeReport.ts test/*.test.ts > k349-suite.log 2>&1
    [ -e k349-done ] && return
    echo "the suite ended: $(grep -E '^ℹ (pass|fail) ' k349-suite.log | tr -d 'ℹ' | tr '\n' ' ')"
    grep '^ *✖' k349-suite.log | sort -u | head -5
  done
}
repeat() {
  local program=$1 times=$2 bad=0 log=k349-$3.log
  export TRACE_FILE=$PWD/k349-$3.txt
  for i in $(seq "$times"); do
    "$program" --test --test-force-exit --import tsx --import ./test/wholeReport.ts --import ./.github/k349/trace.mjs --test-name-pattern "$name" test/agent.test.ts > "$log" 2>&1
    code=$?
    if [ $code = 0 ] && [ "$(grep -cE "✔ (sleeps on its owner's word|.run. is the whole agent)" "$log")" = 2 ]; then said=pass; else said=FAIL; bad=$((bad + 1)); fi
    echo "$3 $i $said after ${SECONDS}s: $(tail -1 "$TRACE_FILE")"
    [ $said = FAIL ] && sed -n '/failing tests/,$p' "$log" | head -40
  done
  echo "$3: $times runs, $bad failed; the window's own loop took the message in $(grep -c "own loop" "$TRACE_FILE"), the look began before the line was stored in $(awk -F'[ ,]+' '{for(i=1;i<NF;i++){if($i=="stored")s=$(i+1);if($i=="looked")l=$(i+1)} if(l+0<s+0)n++} END{print n+0}' "$TRACE_FILE"), the first look missed it in $(grep -c "misses it" "$TRACE_FILE")"
  [ $bad = 0 ]
}
beside &
suite=$!
repeat node "$1" node &
one=$!
(export ELECTRON_RUN_AS_NODE=1; repeat desktop/node_modules/.bin/electron "$1" electron) &
two=$!
wait $one; a=$?
wait $two; b=$?
touch k349-done
kill $suite
[ $a = 0 ] && [ $b = 0 ]
