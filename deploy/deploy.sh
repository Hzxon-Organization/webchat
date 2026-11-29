#!/bin/sh
# Deploys main to /srv/webchat when it changed the app. Cron runs it as root every 5 minutes
# (deploy/setup.sh); run it by hand to deploy at once. Each commit builds in a folder of its own as
# the webchat user, and the service switches to it only once the build passed, so a failed build
# leaves the running one in place.
set -eu
cd /srv/webchat
as() { runuser -u webchat -- env HOME=/srv/webchat "$@"; }
as git -C repo fetch -q origin main
new=$(as git -C repo rev-parse FETCH_HEAD)
old=$(basename "$(readlink current || echo none)")
[ "$new" != "$old" ] || exit 0
as git -C repo checkout -q --detach "$new"
# The commits Vercel skips change nothing that runs here either (D-058).
if [ -d "releases/$old" ] && (cd repo && as env VERCEL_GIT_PREVIOUS_SHA="$old" sh scripts/ignore-build.sh); then
  exit 0
fi
rm -rf "releases/$new"
as mkdir "releases/$new"
as git -C repo archive "$new" | as tar -x -C "releases/$new"
(cd "releases/$new" && as npm ci --no-audit --no-fund && as npm run build)
ln -sfn "releases/$new" current.next
mv -T current.next current
systemctl try-restart webchat
# The three newest builds stay, to go back to one: point current at it and restart the service.
ls -1dt releases/* | tail -n +4 | xargs -r rm -rf
