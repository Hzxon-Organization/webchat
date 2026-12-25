#!/bin/sh
set -eu
here=$(cd "$(dirname "$0")" && pwd)
app=/srv/webchat
cd /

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
install -d $app $app/releases
chown root:root $app $app/releases
install -d -o webchat -g webchat $app/files $app/home
install -d -o postgres -g postgres -m 700 $app/backups
if [ ! -d $app/repo/.git ]; then
  install -d -o webchat -g webchat $app/repo
  runuser -u webchat -- git clone -q https://github.com/Hzxon-Organization/webchat.git $app/repo
fi

has() { query=$1; shift; [ "$(runuser -u postgres -- psql -qtA "$@" -c "$query")" = 1 ]; }
has "SELECT 1 FROM pg_roles WHERE rolname = 'webchat'" || runuser -u postgres -- createuser webchat
has "SELECT 1 FROM pg_database WHERE datname = 'webchat'" || runuser -u postgres -- createdb -O webchat webchat
if [ -n "${SUDO_USER:-}" ] && [ "$SUDO_USER" != root ]; then
  has "SELECT 1 FROM pg_roles WHERE rolname = '$SUDO_USER'" || runuser -u postgres -- createuser -g webchat "$SUDO_USER"
fi
if [ -f "$here/webchat.dump" ]; then
  if has "SELECT 1 FROM pg_namespace WHERE nspname = 'webchat'" -d webchat; then
    echo "webchat.dump is left alone: the database already holds a webchat schema."
  else
    runuser -u webchat -- pg_restore --no-owner --no-privileges --single-transaction -d webchat <"$here/webchat.dump"
  fi
fi

install -m 755 "$here/deploy.sh" /usr/local/sbin/webchat-deploy
# Writable executable memory stays allowed, because V8's JIT needs it.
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
systemctl disable --now webchat-deploy.path 2>/dev/null || true
rm -f /etc/systemd/system/webchat-deploy.path
cat >/etc/systemd/system/webchat-deploy.timer <<EOF
[Unit]
Description=Deploy the newest commit of main that passed CI

[Timer]
OnBootSec=1min
OnUnitActiveSec=2min

[Install]
WantedBy=timers.target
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

# The first time, tailscale prints a link that allows Funnel on the tailnet, and waits until it is opened.
tailscale set --hostname=webchat
tailscale funnel --bg 3000
host=webchat.$(tailscale status --json | python3 -c 'import json, sys; print(json.load(sys.stdin)["MagicDNSSuffix"])')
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
# The server encrypts the tokens of Bark phones under this, so a dump alone cannot alert them (D-309).
if ! grep -q '^BARK_TOKEN_SECRET=.' /etc/webchat.env; then
  secret=$(openssl rand -hex 32)
  printf '\nBARK_TOKEN_SECRET=%s\n' "$secret" >>/etc/webchat.env
fi

rm -f $app/failed
/usr/local/sbin/webchat-deploy
systemctl enable webchat
systemctl restart webchat

# The server keeps the push keys it makes in the database, where every dump would copy them (D-284).
served_key() {
  config=$(curl -fsS -m 5 --retry 60 --retry-delay 1 --retry-connrefused http://127.0.0.1:3000/api/config) &&
    echo "$config" | sed 's/.*"vapidPublicKey":"\([^"]*\)".*/\1/'
}
meta() { runuser -u webchat -- psql -qtA -d webchat -c "$1 FROM webchat.meta WHERE key = 'vapid_keys'"; }
served=$(served_key)
public=$(meta "SELECT value::json->>'publicKey'")
private=$(meta "SELECT value::json->>'privateKey'")
if [ -n "$private" ]; then
  [ "$public" != "$served" ] || printf '\nVAPID_PUBLIC_KEY=%s\nVAPID_PRIVATE_KEY=%s\n' "$public" "$private" >>/etc/webchat.env
  meta DELETE
  systemctl restart webchat
  now=$(served_key)
  if [ "$now" != "$served" ]; then
    echo "The server ignores the VAPID lines at the end of /etc/webchat.env. Fix that file, then: sudo systemctl restart webchat" >&2
    exit 1
  fi
fi

# The server makes these two in the database as well, and deletes a row once it reads the setting (D-311).
row() { runuser -u webchat -- psql -qtA -d webchat -c "SELECT value FROM webchat.meta WHERE key = '$1'"; }
code=$(row invite_code)
files=$(row files_secret)
if [ -n "$code$files" ]; then
  [ -z "$code" ] || grep -q '^INVITE_CODE=.' /etc/webchat.env || printf '\nINVITE_CODE=%s\n' "$code" >>/etc/webchat.env
  [ -z "$files" ] || grep -q '^FILES_SECRET=.' /etc/webchat.env || printf '\nFILES_SECRET=%s\n' "$files" >>/etc/webchat.env
  systemctl restart webchat
  served_key >/dev/null
  code=$(row invite_code)
  files=$(row files_secret)
  if [ -n "$code$files" ]; then
    echo "The server still keeps the invite code or the files secret in the database. It runs an older build, or ignores the INVITE_CODE and FILES_SECRET lines of /etc/webchat.env. Fix that, then run this script again." >&2
    exit 1
  fi
fi
systemctl enable --now webchat-deploy.timer
echo "WebChat runs at https://$host"
