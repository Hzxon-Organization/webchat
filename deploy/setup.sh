#!/bin/sh
# Sets up WebChat on an Ubuntu 24.04 server that is on a tailnet, as root: Node 26, Postgres 18,
# a webchat user and service, a deploy of main every 5 minutes, a nightly dump of the database,
# and a public HTTPS address through Tailscale Funnel. Running it again updates the service, the
# deploy script and the schedule, and leaves the database, the settings and the builds alone.
# A database to move here goes next to this script as webchat.dump (README, "Host it on a server").
set -eu
here=$(cd "$(dirname "$0")" && pwd)
app=/srv/webchat
cd /

# Ubuntu's own Node and Postgres are older than the ones WebChat is built and tested with.
install -d /etc/apt/keyrings
if ! grep -rqs deb.nodesource.com /etc/apt/sources.list.d; then
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key -o /etc/apt/keyrings/nodesource.asc
  echo 'deb [signed-by=/etc/apt/keyrings/nodesource.asc] https://deb.nodesource.com/node_26.x nodistro main' \
    >/etc/apt/sources.list.d/nodesource.list
fi
if ! grep -rqs apt.postgresql.org /etc/apt/sources.list.d; then
  apt-get install -y postgresql-common
  /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y
fi
apt-get update
apt-get install -y nodejs postgresql-18 git

id webchat >/dev/null 2>&1 || useradd --system --user-group --home-dir $app --shell /usr/sbin/nologin webchat
install -d -o webchat -g webchat $app $app/releases $app/files
install -d -o postgres -g postgres -m 700 $app/backups
[ -d $app/repo ] || runuser -u webchat -- git clone -q https://github.com/Hzxon/webchat.git $app/repo

# The service signs in to Postgres as the webchat user, so the database needs no password.
has() { query=$1; shift; [ "$(runuser -u postgres -- psql -qtA "$@" -c "$query")" = 1 ]; }
has "SELECT 1 FROM pg_roles WHERE rolname = 'webchat'" || runuser -u postgres -- createuser webchat
has "SELECT 1 FROM pg_database WHERE datname = 'webchat'" || runuser -u postgres -- createdb -O webchat webchat
# The account that ran sudo can read the database for checks, with psql -d webchat.
if [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != root ]; then
  has "SELECT 1 FROM pg_roles WHERE rolname = '$SUDO_USER'" || runuser -u postgres -- createuser -g webchat "$SUDO_USER"
fi
# Before the first start, which would create an empty schema in its place.
if [ -f "$here/webchat.dump" ] && ! has "SELECT 1 FROM pg_namespace WHERE nspname = 'webchat'" -d webchat; then
  runuser -u webchat -- pg_restore --no-owner --no-privileges --exit-on-error -d webchat <"$here/webchat.dump"
fi

install -m 755 "$here/deploy.sh" /usr/local/sbin/webchat-deploy
cat >/etc/systemd/system/webchat.service <<EOF
[Unit]
Description=WebChat
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
User=webchat
EnvironmentFile=/etc/webchat.env
WorkingDirectory=$app/current
ExecStart=/usr/bin/node dist/server/index.js
Restart=always
RestartSec=2
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
ReadWritePaths=$app/files

[Install]
WantedBy=multi-user.target
EOF
cat >/etc/cron.d/webchat <<EOF
# WebChat: deploy main when it changes, and dump the database every night (deploy/setup.sh).
PATH=/usr/sbin:/usr/bin:/sbin:/bin
*/5 * * * * root flock -n /run/webchat-deploy.lock systemd-cat -t webchat-deploy /usr/local/sbin/webchat-deploy
30 3 * * * postgres pg_dump -Fc -d webchat -f $app/backups/webchat-\$(date +\%a).dump
EOF
systemctl daemon-reload

# The address is https://webchat.<tailnet>.ts.net. The first time, tailscale prints a link that
# allows Funnel on the tailnet, and waits until it is opened.
tailscale set --hostname=webchat
tailscale funnel --bg 3000
host=webchat.$(tailscale status --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["MagicDNSSuffix"])')
if [ ! -f /etc/webchat.env ]; then
  install -m 600 /dev/null /etc/webchat.env
  cat >/etc/webchat.env <<EOF
# WebChat's settings. .env.example explains each, such as INVITE_CODE and the GitHub ones.
# After a change: sudo systemctl restart webchat
HOST=127.0.0.1
PORT=3000
TRUST_PROXY=loopback
DATABASE_URL=postgresql://webchat@localhost/webchat?host=/var/run/postgresql
FILES_DIR=$app/files
VAPID_SUBJECT=https://$host
EOF
fi

/usr/local/sbin/webchat-deploy
systemctl enable webchat
systemctl restart webchat
echo "WebChat runs at https://$host"
