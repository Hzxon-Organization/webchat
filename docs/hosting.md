# Hosting WebChat

For the owner, who hosts WebChat on their own server. Users read the [README](../README.md). Local
development is in [AGENTS.md](../AGENTS.md), under Commands. [.env.example](../.env.example) lists
every setting.

WebChat needs Node.js 26, the version `engines` in `package.json` pins. `npm run build && npm start`
runs everything in one Node process on `PORT` (default 3000), with PGlite or any Postgres in
`DATABASE_URL`. Without `DATABASE_URL`, the server uses an embedded Postgres (PGlite) in
`data/pglite`. Browsers allow push on `http://localhost`. Behind a proxy that terminates HTTPS, set
`TRUST_PROXY=1`.

## Host it on a server

[deploy/setup.sh](../deploy/setup.sh) sets up an Ubuntu 24.04 server on a tailnet. It installs
Node 26 and Postgres 18 and runs WebChat as a service in a systemd sandbox. Tailscale Funnel gives
it a public HTTPS address, `https://webchat.<tailnet>.ts.net`, with no domain and no open port.

1. Copy `deploy/setup.sh` and `deploy/deploy.sh` into one folder on the server.
2. To move an existing database, dump its `webchat` schema into that folder as `webchat.dump`. Leave
   out the push subscriptions when the address changes. Setup restores it before the first start
   and points Bark links at the new address. When the address stays, first copy the old server's
   `/etc/webchat.env` to the new one, since it holds the Web Push keys. Setup keeps that file. When
   it changes, replace `INVITE_CODE` and `BARK_TOKEN_SECRET` in the new file with the old ones in
   step 5. Otherwise the invite code is another one, and linked Bark phones get no alerts.

   ```bash
   pg_dump "$OLD_DATABASE_URL" --schema=webchat --format=custom --no-owner --no-privileges --exclude-table-data=webchat.push_subscriptions -f webchat.dump
   ```

3. Run the script as root. The first time, open the link Tailscale prints to allow Funnel. Then turn
   off key expiry for the machine in the Tailscale admin console, or the address stops working when
   the key expires.

   ```bash
   sudo sh setup.sh
   ```

4. If your tailnet policy limits what reaches a tagged server, grant your own devices port 443 on
   it. Devices on the tailnet skip Funnel: MagicDNS sends them to the server's tailnet address, and
   without this grant the site times out for them while it works for everyone else.

   ```jsonc
   {"src": ["my-mac"], "dst": ["tag:webchat"], "ip": ["tcp:443"]},
   ```

5. Add your settings to `/etc/webchat.env`, such as `BARK_APNS_KEY` and the GitHub ones, and replace
   the `INVITE_CODE` that setup wrote there if you want your own. Then restart. A value of several
   lines, such as `BARK_APNS_KEY`, goes on one line in single quotes, with `\n` where each line ends,
   or the server does not start.

   ```bash
   sudo systemctl restart webchat
   ```

6. On GitHub, move every address to the new one: the OAuth App's callback URL
   (`/api/github/callback`), and the GitHub App's callback URL (`/api/github/app/callback`), Setup
   URL (`/api/github/app/setup`) and Webhook URL (`/api/github/webhook`).

The first start generates the invite code, and setup moves it to `/etc/webchat.env`, where you can
change it. The server log prints it. Share the address and the code, or a link that fills it in:
`https://webchat.<tailnet>.ts.net/?invite=YOUR_CODE`.

The Web Push keys are `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` in `/etc/webchat.env`. The server
makes them on its first start, and setup moves them there from the database, so that a leaked dump
cannot push to anyone's browser (D-284). Never change them: that breaks every push subscription. The
nightly dumps do not hold them, so keep a copy of `/etc/webchat.env` in a safe place, apart from the
dumps.

A server set up before #745 has its keys in the database until you copy the two scripts again and
run `setup.sh`. The keys stay the same. Dumps from before then still hold the private key. The
nightly ones are overwritten within a week. Delete other copies and snapshots yourself.

Bark alerts for iPhones without Web Push need `BARK_APNS_KEY`, the text of the `.p8` APNs key that
[Bark's documentation](https://github.com/Finb/Bark/blob/master/docs/en-us/cert.md) publishes.
`BARK_APNS_KEY_ID` and `BARK_APNS_TEAM_ID` override the built-in ids for another build of Bark.

That key is public, so the token of a linked phone is all it takes to alert it. The server encrypts
those tokens, and the token and alert key of each link, under `BARK_TOKEN_SECRET`, which setup makes
in `/etc/webchat.env` (D-309). Never change it: linked phones then get no alerts until the old value
is back or Bark is opened on each, and encrypted alerts also need a new key from the bell dialog. A
restored database needs the same value, so it belongs in your copy of that file. On a server set up
before #799, copy the two scripts again and run `setup.sh`. Dumps from before then still hold the
phones' tokens, and those from before #803 the links' tokens and keys. Unlinking Bark in the bell
dialog and linking it again makes a new link.

The invite code and the key that signs the addresses of files are `INVITE_CODE` and `FILES_SECRET` in
`/etc/webchat.env`. Setup moves both there from the database, so that a leaked dump lets nobody sign
up or download a file's ciphertext (D-311). On a server set up before #802, copy the two scripts
again and run `setup.sh`. Both stay the same, and dumps from before then still hold them. If such a
dump leaks, change both and restart, with the output of `openssl rand -hex 32` as `FILES_SECRET`. That
locks nobody out: it only ends the file addresses that are out, which last an hour at most.

Photos and files keep their ciphertext in `FILES_DIR`. WebChat refuses files at 900 MB or 1,800
uploads a month, and each person at 225 MB and 450 uploads. The server deletes any file there that
its database does not name, so never start it on another database with the same folder (D-276).

A commit to `main` deploys once CI's `checks` pass on it (D-211). Every 2 minutes the
`webchat-deploy.timer` unit asks GitHub for the newest push to `main` whose CI run passed. When
that commit changes the app, the server builds it under `/srv/webchat/releases` and restarts on it.
If the build fails or does not answer within a minute, the previous one keeps running. That commit
is retried once a newer one passes CI, or after `sudo rm /srv/webchat/failed && sudo webchat-deploy`.
A commit that fails CI never deploys. `sudo webchat-deploy` deploys at once, without waiting for
the timer. `journalctl -u webchat` shows the server's log, and `journalctl -t webchat-deploy` the
builds.

To go back to an older build by hand, hold the deploys first. Delete `/srv/webchat/hold` once
`main` is fixed.

```bash
sudo touch /srv/webchat/hold
sudo ln -sfn releases/<commit> /srv/webchat/current
sudo systemctl restart webchat
```

A change to `deploy/` reaches the server only when you copy the two scripts again and run
`setup.sh`.

Every night the database is dumped to `/srv/webchat/backups`, one file per weekday;
`journalctl -t webchat-backup` shows failures. Those dumps sit on the same disk, so take snapshots
of the server too.

When the address changes, everyone signs in again at the new one, and their history stays
readable. Each device turns notifications on again, an iPhone adds the new address to its Home
Screen, and a coding agent connects again.

## GitHub

Each GitHub setting below goes into `/etc/webchat.env`, followed by `sudo systemctl restart
webchat`.

### The Pull requests pane

1. On GitHub, open [New OAuth App](https://github.com/settings/applications/new). Set the homepage
   URL to your site and the callback URL to `https://webchat.<tailnet>.ts.net/api/github/callback`.
   Register it, then generate a client secret.
2. Set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`, and restart. Each person presses **Connect
   GitHub** in the pane.

The server encrypts each token with a key derived from `GITHUB_CLIENT_SECRET`. Changing that secret
makes everyone connect again.

For local development, register a second OAuth App with
`http://localhost:5173/api/github/callback`, and run
`GITHUB_CLIENT_ID=... GITHUB_CLIENT_SECRET=... npm run dev`.

### Project repositories

Projects link repositories through a GitHub App, separate from the OAuth App.

1. On GitHub, open [New GitHub App](https://github.com/settings/apps/new) and fill it in:
   - **GitHub App name**: any name. Note its name in the app's URL, such as `webchat-for-capstone`.
   - **Homepage URL**: your site.
   - **Callback URL**: `https://webchat.<tailnet>.ts.net/api/github/app/callback`, and
     `http://localhost:5173/api/github/app/callback` for local development.
   - Leave **Request user authorization (OAuth) during installation** off.
   - **Setup URL**: `https://webchat.<tailnet>.ts.net/api/github/app/setup`, with **Redirect on
     update** ticked.
   - **Webhook URL**: `https://webchat.<tailnet>.ts.net/api/github/webhook`, with a **Webhook
     secret**, such as the output of `openssl rand -hex 32`.
   - **Repository permissions**: Pull requests, Read-only. Nothing else.
   - **Subscribe to events**: Pull request.
   - **Where can this GitHub App be installed**: Any account.
2. Create the app, then generate a client secret on its page.
3. Set `GITHUB_APP_SLUG` (the app's URL name), `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`
   and `GITHUB_WEBHOOK_SECRET`, and restart. A project's owner opens the GitHub button on the
   project and presses **Install on GitHub**.

GitHub cannot reach `localhost`, so local webhooks need a tunnel, such as [smee.io](https://smee.io).

### How the pane polls

GitHub does not notify the OAuth App, so the server asks at most once a minute per account. Open
tabs make it check every 1 to 3 minutes. With every tab closed, the server checks every 2 minutes
on its own (`GITHUB_POLL_SECONDS`), and it repeats urgent pushes on its own too.

## Versions and upgrades

WebChat follows [Semantic Versioning](https://semver.org). It is in early development, so every
version starts with 0 and any release may change how it runs. Each release has a tag such as
`v0.1.0`, and `CHANGELOG.md` lists its changes. The server deploys `main`, which can be ahead of the
latest release. A coding agent follows its server's release, forward only, so update the server
first.

The desktop app ships only with a release. To try a desktop change before one, run the `desktop`
workflow by hand on its branch, then download that system's installer from the run:

```bash
gh workflow run desktop.yml --ref <branch>
gh run download <run-id> --name WebChat-macOS-<commit>
```

The run keeps the installers for 7 days. Their version is the latest release's, so the app's
updater leaves them alone until a newer release ships. Download with `gh`, not the browser: macOS
blocks an unsigned app that a browser downloaded until you allow it in Privacy & Security.
