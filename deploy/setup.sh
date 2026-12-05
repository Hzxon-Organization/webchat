#!/bin/sh
# Sets up WebChat on an Ubuntu 24.04 server that is on a tailnet, as root: Node 26, Postgres 18,
# a webchat user and service, a deploy of each commit that passes CI on main, a nightly dump of the
# database, and a public HTTPS address through Tailscale Funnel. Running it again updates the
# service, the deploy script and the schedule, and leaves the database, the settings and the builds
# alone.
# A database to move here goes next to this script as webchat.dump (docs/hosting.md, "Host it on a server").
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
# Root owns the folders root's deploy writes and deletes in, so the build, which runs as webchat,
# cannot steer those writes, and the dumps stay out of its reach.
install -d $app $app/releases
chown root:root $app $app/releases
install -d -o webchat -g webchat $app/files $app/home
install -d -o postgres -g postgres -m 700 $app/backups
# CI's deploy job writes the commit that passed here, from the runner's container (docs/hosting.md).
# mkdir leaves alone the owner that step gives it.
mkdir -p $app/trigger
if [ ! -d $app/repo/.git ]; then
  install -d -o webchat -g webchat $app/repo
  runuser -u webchat -- git clone -q https://github.com/Hzxon-Organization/webchat.git $app/repo
fi

# The service signs in to Postgres as the webchat user, so the database needs no password.
has() { query=$1; shift; [ "$(runuser -u postgres -- psql -qtA "$@" -c "$query")" = 1 ]; }
has "SELECT 1 FROM pg_roles WHERE rolname = 'webchat'" || runuser -u postgres -- createuser webchat
has "SELECT 1 FROM pg_database WHERE datname = 'webchat'" || runuser -u postgres -- createdb -O webchat webchat
# The account that ran sudo can read the database for checks, with psql -d webchat.
if [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != root ]; then
  has "SELECT 1 FROM pg_roles WHERE rolname = '$SUDO_USER'" || runuser -u postgres -- createuser -g webchat "$SUDO_USER"
fi
# Before the first start, which would create an empty schema in its place. One transaction, so a
# restore cut short leaves nothing behind and the next run restores again.
if [ -f "$here/webchat.dump" ]; then
  if has "SELECT 1 FROM pg_namespace WHERE nspname = 'webchat'" -d webchat; then
    echo "webchat.dump is left alone: the database already holds a webchat schema."
  else
    runuser -u webchat -- pg_restore --no-owner --no-privileges --single-transaction -d webchat <"$here/webchat.dump"
  fi
fi

install -m 755 "$here/deploy.sh" /usr/local/sbin/webchat-deploy
# A sandbox, so a hole in the server or a dependency reaches little of the machine (the
# service-sandbox decision). It keeps the network and writable executable memory, which V8's JIT
# needs. A blocked system call fails with EPERM instead of killing Node, which then falls back.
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
CapabilityBoundingSet=
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectKernelLogs=yes
ProtectControlGroups=yes
ProtectClock=yes
ProtectHostname=yes
ProtectProc=invisible
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
RestrictNamespaces=yes
RestrictRealtime=yes
RestrictSUIDSGID=yes
LockPersonality=yes
RemoveIPC=yes
UMask=0077
SystemCallArchitectures=native
SystemCallFilter=@system-service
SystemCallFilter=~@privileged
SystemCallErrorNumber=EPERM

[Install]
WantedBy=multi-user.target
EOF
# A commit deploys only once CI's checks pass on it (D-170): the deploy job writes it to the trigger
# file, and this path unit runs the deploy.
cat >/etc/systemd/system/webchat-deploy.path <<EOF
[Unit]
Description=Deploy WebChat when CI passes a commit of main

[Path]
PathChanged=$app/trigger/main

[Install]
WantedBy=multi-user.target
EOF
cat >/etc/systemd/system/webchat-deploy.service <<EOF
[Unit]
Description=Deploy the commit of main that passed CI

[Service]
Type=oneshot
SyslogIdentifier=webchat-deploy
ExecStart=/usr/local/sbin/webchat-deploy
EOF
cat >/etc/cron.d/webchat <<EOF
# WebChat: dump the database every night (deploy/setup.sh).
PATH=/usr/sbin:/usr/bin:/sbin:/bin
30 3 * * * postgres systemd-cat -t webchat-backup sh -c 'pg_dump -Fc -d webchat -f $app/backups/next.dump && mv $app/backups/next.dump $app/backups/webchat-\$(date +\%a).dump'
EOF
systemctl daemon-reload

# The address is https://webchat.<tailnet>.ts.net. The first time, tailscale prints a link that
# allows Funnel on the tailnet, and waits until it is opened.
tailscale set --hostname=webchat
tailscale funnel --bg 3000
host=webchat.$(tailscale status --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["MagicDNSSuffix"])')
# A Bark link names the address it was made on, and a moved database still names the old one.
if has "SELECT 1 WHERE to_regclass('webchat.bark_links') IS NOT NULL" -d webchat; then
  runuser -u webchat -- psql -q -d webchat -c "UPDATE webchat.bark_links SET origin = 'https://$host' WHERE origin <> 'https://$host'"
fi
if [ ! -f /etc/webchat.env ]; then
  install -m 600 /dev/null /etc/webchat.env
  cat >/etc/webchat.env <<EOF
# WebChat's settings. .env.example explains each, such as INVITE_CODE and the GitHub ones.
# A value of several lines, such as BARK_APNS_KEY, goes on one line in single quotes, with \n
# where each line ends. After a change: sudo systemctl restart webchat
HOST=127.0.0.1
PORT=3000
TRUST_PROXY=loopback
DATABASE_URL=postgresql://webchat@localhost/webchat?host=/var/run/postgresql
FILES_DIR=$app/files
VAPID_SUBJECT=https://$host
EOF
fi

# Running setup again retries a commit that failed before.
rm -f $app/failed
/usr/local/sbin/webchat-deploy
systemctl enable webchat
systemctl restart webchat
systemctl enable --now webchat-deploy.path
echo "WebChat runs at https://$host"
