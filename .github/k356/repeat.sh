#!/bin/bash
# Temporary, for K-356: repeat.sh <times> <file> <words of the test's name> runs that test again and again beside HOGS busy loops. LIMIT is the run's --test-timeout.
times=$1 file=$2 only=$3 bad=0
for _ in $(seq "${HOGS:-0}"); do [ "${HOGS:-0}" = 0 ] || { (while :; do :; done) & hogs="$hogs $!"; }; done
log=$(mktemp)
for i in $(seq "$times"); do
  node --test --test-timeout="${LIMIT:-15000}" --test-force-exit --import tsx --import ./test/wholeReport.ts --test-name-pattern "$only" "test/$file.test.ts" > "$log" 2>&1; code=$?
  line=$(sed '/failing tests/,$d' "$log" | grep -E "^ *(✔|✖) .*($only)" | sed -E 's/^ *(.) .*\(([0-9.]+)ms\).*/\1 \2 ms/')
  [ -n "$line" ] && [ $code = 0 ] || { bad=$((bad + 1)); sed -n '/failing tests/,$p' "$log" | grep -E "Error|timed out|^ +'|^[+-] " | cut -c1-160 | sort -u | head -5; }
  echo "$i $line $(grep -E '^shown' "$log" | paste -sd, -)"
done
uptime
kill $hogs 2>/dev/null
echo "RESULT $file, ${HOGS:-0} busy loops: $bad of $times failed"
