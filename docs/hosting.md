# Hosting WebChat

For the owner, who hosts WebChat. Users read the [README](../README.md). Local development is in
[AGENTS.md](../AGENTS.md), under Commands. [.env.example](../.env.example) lists every setting.

WebChat needs Node.js 26, the version `engines` in `package.json` pins. Without `DATABASE_URL`, the
server uses an embedded Postgres (PGlite) in `data/pglite`. Browsers allow push on
`http://localhost`.

## Deploy to Vercel (free) with Supabase (free)

1. Sign in to Vercel, link this folder to a new project, and add a free Supabase database in the
   function's region (`regions` in [vercel.json](../vercel.json), `sin1`). The integration sets
   `POSTGRES_URL`.

   ```bash
   npx vercel login
   npx vercel link --yes
   npx vercel integration add supabase --billing-plan free --meta region=sin1
   ```

2. Set the invite code. The command asks for the value:

   ```bash
   npx vercel env add INVITE_CODE production
   ```

   The first start generates the Web Push keys and keeps them in the database. Optional:
   `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` bring your own pair (never change it later),
   `VAPID_SUBJECT` (defaults to the production URL) and `DATABASE_CA_CERT` (Supabase's root CA).

   Bark alerts for iPhones without Web Push need `BARK_APNS_KEY`, the text of the `.p8` APNs key
   that [Bark's documentation](https://github.com/Finb/Bark/blob/master/docs/en-us/cert.md)
   publishes. `BARK_APNS_KEY_ID` and `BARK_APNS_TEAM_ID` override the built-in ids for another
   build of Bark.

   Photos and files need a private Blob store connected to the project, which sets `BLOB_STORE_ID`:

   ```bash
   npx vercel blob create-store webchat-files --access private --yes
   ```

3. Deploy:

   ```bash
   npx vercel deploy --prod
   ```

Vercel serves `dist/client` and runs `api/index.ts` as one function for every `/api/*` request. The
tables live in a `webchat` schema, which Supabase's REST API does not expose. A Supabase Cron job,
`webchat-urgent-ring`, repeats urgent pushes.

Only `main` deploys from Git. A preview could not connect GitHub and would run a branch's migration
on the shared database. To try a branch, deploy it by hand with `npx vercel deploy`.

Share the address and the invite code, or a link that fills it in:
`https://your-app.vercel.app/?invite=YOUR_CODE`.

### Free plan limits to know

- Vercel Hobby is for personal, non-commercial use.
- Hobby's Blob storage holds 1 GB and takes 2,000 uploads a month; a store over that is blocked for
  30 days. WebChat refuses files at 900 MB or 1,800 uploads a month, and each person at 225 MB and
  450 uploads.
- Supabase pauses a free project after about a week with no activity. Resume it from the Supabase
  dashboard.

## Self-hosting

`npm run build && npm start` runs everything in one Node process on `PORT` (default 3000), with
PGlite or any Postgres in `DATABASE_URL`. Put it behind HTTPS (for example Caddy) and set
`TRUST_PROXY=1`.

### Host it on a server

[deploy/setup.sh](../deploy/setup.sh) sets up an Ubuntu 24.04 server on a tailnet. It installs
Node 26 and Postgres 18 and runs WebChat as a service. Tailscale Funnel gives it a public HTTPS
address, `https://webchat.<tailnet>.ts.net`, with no domain and no open port.

1. Copy `deploy/setup.sh` and `deploy/deploy.sh` into one folder on the server.
2. To move an existing database, dump its `webchat` schema into that folder as `webchat.dump`. Leave
   out the push subscriptions when the address changes. Setup restores it before the first start
   and points Bark links at the new address.

   ```bash
   pg_dump "$OLD_DATABASE_URL" --schema=webchat --format=custom --no-owner --no-privileges --exclude-table-data=webchat.push_subscriptions -f webchat.dump
   ```

3. Run the script as root. The first time, open the link Tailscale prints to allow Funnel. Then turn
   off key expiry for the machine in the Tailscale admin console, or the address stops working when
   the key expires.

   ```bash
   sudo sh setup.sh
   ```

4. Add your settings to `/etc/webchat.env`, such as `INVITE_CODE`, `BARK_APNS_KEY` and the GitHub
   ones, then restart. A value of several lines, such as `BARK_APNS_KEY`, goes on one line in single
   quotes, with `\n` where each line ends, or the server does not start.

   ```bash
   sudo systemctl restart webchat
   ```

5. On GitHub, move every address to the new one: the OAuth App's callback URL
   (`/api/github/callback`), and the GitHub App's callback URL (`/api/github/app/callback`), Setup
   URL (`/api/github/app/setup`) and Webhook URL (`/api/github/webhook`).

The server checks `main` every 5 minutes. When a commit changes the app, it builds it under
`/srv/webchat/releases` and restarts on it. If the build fails or does not answer within a minute,
the previous one keeps running, and that commit is retried once `main` moves on or after
`sudo rm /srv/webchat/failed`. `journalctl -u webchat` shows the server's log, and
`journalctl -t webchat-deploy` the builds.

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

### The Pull requests pane

1. On GitHub, open [New OAuth App](https://github.com/settings/applications/new). Set the homepage
   URL to your site and the callback URL to `https://your-app.vercel.app/api/github/callback`.
   Register it, then generate a client secret.
2. Give the server the client ID and the secret. Each command asks for the value:

   ```bash
   npx vercel env add GITHUB_CLIENT_ID production
   npx vercel env add GITHUB_CLIENT_SECRET production
   ```

3. Deploy again. Each person presses **Connect GitHub** in the pane.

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
   - **Callback URL**: `https://your-app.vercel.app/api/github/app/callback`, and
     `http://localhost:5173/api/github/app/callback` for local development.
   - Leave **Request user authorization (OAuth) during installation** off.
   - **Setup URL**: `https://your-app.vercel.app/api/github/app/setup`, with **Redirect on update**
     ticked.
   - **Webhook URL**: `https://your-app.vercel.app/api/github/webhook`, with a **Webhook secret**,
     such as the output of `openssl rand -hex 32`.
   - **Repository permissions**: Pull requests, Read-only. Nothing else.
   - **Subscribe to events**: Pull request.
   - **Where can this GitHub App be installed**: Any account.
2. Create the app, then generate a client secret on its page.
3. Give the server the app's URL name, client ID, client secret and webhook secret. Each command
   asks for the value:

   ```bash
   npx vercel env add GITHUB_APP_SLUG production
   npx vercel env add GITHUB_APP_CLIENT_ID production
   npx vercel env add GITHUB_APP_CLIENT_SECRET production
   npx vercel env add GITHUB_WEBHOOK_SECRET production
   ```

4. Deploy again. A project's owner opens the GitHub button on the project and presses **Install on
   GitHub**.

GitHub cannot reach `localhost`, so local webhooks need a tunnel, such as [smee.io](https://smee.io).

### How the pane polls

GitHub does not notify the OAuth App, so the server asks at most once a minute per account. Open
tabs make it check every 1 to 3 minutes. To alert with every tab closed, something must poll:

- **A self-hosted server** (`npm start`) checks every 2 minutes on its own (`GITHUB_POLL_SECONDS`).
- **On Vercel with Supabase**, the server enables `pg_cron` and `pg_net` and adds a Supabase Cron
  job, `webchat-github-poll`, that calls `GET /api/github/poll` every 2 minutes. Nothing to set up.
  To stop it, deactivate the job on Supabase's Cron page.
- **With another Postgres on Vercel**, or if Supabase refuses the extensions (the server log says
  why), set `CRON_SECRET` and have a scheduler call `GET /api/github/poll` with
  `Authorization: Bearer <CRON_SECRET>` every few minutes. For example, a GitHub Actions workflow
  with the secret saved as `WEBCHAT_CRON_SECRET`:

  ```yaml
  on:
    schedule:
      - cron: '*/5 * * * *'
  jobs:
    poll:
      runs-on: ubuntu-latest
      steps:
        - run: curl -fsS -H "Authorization: Bearer ${{ secrets.WEBCHAT_CRON_SECRET }}" https://your-app.vercel.app/api/github/poll
  ```

  On a Vercel plan with frequent cron jobs, add
  `"crons": [{ "path": "/api/github/poll", "schedule": "*/5 * * * *" }]` to
  [vercel.json](../vercel.json) instead. Vercel sends `CRON_SECRET` itself.

## Versions and upgrades

WebChat follows [Semantic Versioning](https://semver.org). It is in early development, so every
version starts with 0 and any release may change how it runs. Each release has a tag such as
`v0.1.0`, and `CHANGELOG.md` lists its changes. Before you upgrade, read the breaking changes of
each release you skip. A Vercel deployment of main can be ahead of the latest release. A coding
agent follows its server's release, forward only, so update the server first.
