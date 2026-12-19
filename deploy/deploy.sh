#!/bin/sh
set -eu
cd /srv/webchat
exec 9>/run/webchat-deploy.lock
flock -w 900 9 || { echo "Another deploy has held the lock for 15 minutes." >&2; exit 1; }
[ ! -e hold ] || exit 0
as() { runuser -u webchat -- env HOME=/srv/webchat/home "$@" 9>&-; }
as git -C repo fetch -q origin main
new=$(curl -fsS -m 20 'https://api.github.com/repos/Hzxon-Organization/webchat/actions/workflows/ci.yml/runs?branch=main&event=push&status=success&per_page=1' |
  python3 -c 'import json, sys; print(json.load(sys.stdin)["workflow_runs"][0]["head_sha"])')
case $new in *[!0-9a-f]* | '') echo "GitHub named no commit that passed CI." >&2; exit 1 ;; esac
as git -C repo merge-base --is-ancestor "$new" FETCH_HEAD || { echo "$new is not on main." >&2; exit 1; }
old=$(basename "$(readlink current || echo none)")
[ "$new" != "$old" ] && [ "$new" != "$(cat failed 2>/dev/null)" ] || exit 0
as git -C repo checkout -q --detach "$new"
if [ -d "releases/$old" ] && (cd repo && as env PREVIOUS_SHA="$old" sh scripts/ignore-build.sh); then
  exit 0
fi
fail() {
  rm -rf "releases/$new"
  echo "$new" >failed
  echo "$1 It is tried again once a newer commit passes CI, or after: sudo rm /srv/webchat/failed && sudo webchat-deploy" >&2
  exit 1
}
use() {
  ln -sfn "releases/$1" current.next
  mv -T current.next current
}
rm -rf "releases/$new"
install -d -o webchat -g webchat "releases/$new"
as git -C repo archive "$new" | as tar -x -C "releases/$new"
(cd "releases/$new" && as npm ci --no-audit --no-fund) || { rm -rf "releases/$new"; exit 1; }
(cd "releases/$new" && as npm run build) || fail "The build of $new failed."
[ ! -e hold ] || exit 0
use "$new"
if systemctl is-active -q webchat; then
  systemctl restart webchat
  tries=30
  until curl -fs -m 5 -o /dev/null http://127.0.0.1:3000/api/config; do
    tries=$((tries - 1))
    if [ "$tries" = 0 ]; then
      [ ! -d "releases/$old" ] || { use "$old" && systemctl restart webchat; }
      fail "$new did not answer within a minute, so the service went back to $old."
    fi
    sleep 2
  done
fi
ls -1dt releases/* | grep -vxF -e "releases/$new" -e "releases/$old" | tail -n +2 | xargs -r rm -rf
