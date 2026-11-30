#!/bin/sh
# Deploys to /srv/webchat the commit of main that passed CI, when it changed the app. CI's deploy
# job writes that commit to trigger/main, and the webchat-deploy path unit then runs this as root
# (deploy/setup.sh, D-170); run it by hand to deploy that commit again at once. Each commit builds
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
# Main may already hold commits whose checks have not passed, so deploy the one CI wrote. Anything
# in the runner's container can write the file, so take only a commit that is on main. Setup's
# first deploy comes before any CI run and takes main.
new=$(cat trigger/main 2>/dev/null || as git -C repo rev-parse FETCH_HEAD)
case $new in *[!0-9a-f]* | '') echo "trigger/main holds no commit id." >&2; exit 1 ;; esac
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
# A newer commit may have passed CI during this build, and the path unit does not start a deploy
# while one runs, so run again for it. The new run opens the lock afresh.
[ ! -e trigger/main ] || [ "$(cat trigger/main)" = "$new" ] || exec "$0"
