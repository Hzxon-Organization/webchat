#!/bin/sh
# Deploys to /srv/webchat the newest commit of main that passed CI, when it changed the app. The
# webchat-deploy timer runs this as root every 2 minutes (deploy/setup.sh, D-211); run it by hand
# to deploy at once. Each commit builds
# as the webchat user in a folder of its own. The service moves to it only once the build passed,
# and goes back to the build before when the new one does not answer within a minute.
set -eu
cd /srv/webchat
# The path unit, setup.sh and a deploy by hand take turns. A run that waits 15 minutes gives up,
# so stuck runs cannot pile up behind a deploy that hangs.
exec 9>/run/webchat-deploy.lock
flock -w 900 9 || { echo "Another deploy has held the lock for 15 minutes." >&2; exit 1; }
# A rollback by hand holds the deploys until the file is gone (docs/hosting.md, "Host it on a server").
[ ! -e hold ] || exit 0
# The lock's descriptor stays out of the build, so a process the build leaves behind cannot hold it.
as() { runuser -u webchat -- env HOME=/srv/webchat/home "$@" 9>&-; }
as git -C repo fetch -q origin main
# Main may already hold commits whose checks have not passed, so ask GitHub for the newest push to
# main whose CI run passed. The repository is public, so this needs no token, and 30 calls an hour
# stay under GitHub's 60 for a caller without one. Take only a commit that is on main.
new=$(curl -fsS -m 20 'https://api.github.com/repos/Hzxon-Organization/webchat/actions/workflows/ci.yml/runs?branch=main&event=push&status=success&per_page=1' |
  python3 -c 'import json, sys; print(json.load(sys.stdin)["workflow_runs"][0]["head_sha"])')
case $new in *[!0-9a-f]* | '') echo "GitHub named no commit that passed CI." >&2; exit 1 ;; esac
as git -C repo merge-base --is-ancestor "$new" FETCH_HEAD || { echo "$new is not on main." >&2; exit 1; }
old=$(basename "$(readlink current || echo none)")
# A commit that failed is tried again once a newer one passes CI, or once the file is gone.
[ "$new" != "$old" ] && [ "$new" != "$(cat failed 2>/dev/null)" ] || exit 0
as git -C repo checkout -q --detach "$new"
# A commit that changes nothing the app runs needs no new build (D-058).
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
# A failed install is mostly the network, so the next run tries it again.
(cd "releases/$new" && as npm ci --no-audit --no-fund) || { rm -rf "releases/$new"; exit 1; }
(cd "releases/$new" && as npm run build) || fail "The build of $new failed."
# A rollback by hand during the build holds this one too.
[ ! -e hold ] || exit 0
use "$new"
if systemctl is-active -q webchat; then
  systemctl restart webchat
  tries=30
  # setup.sh serves the app on this port and points Funnel at it.
  until curl -fs -m 5 -o /dev/null http://127.0.0.1:3000/api/config; do
    tries=$((tries - 1))
    if [ "$tries" = 0 ]; then
      [ ! -d "releases/$old" ] || { use "$old" && systemctl restart webchat; }
      fail "$new did not answer within a minute, so the service went back to $old."
    fi
    sleep 2
  done
fi
# The build before this one and the newest other stay, to go back to by hand.
ls -1dt releases/* | grep -vxF -e "releases/$new" -e "releases/$old" | tail -n +2 | xargs -r rm -rf
