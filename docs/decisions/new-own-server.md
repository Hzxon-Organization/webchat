### D: WebChat runs only on the owner's server

Status: Proposed 2026-11-30.

The owner hosts the only deployment, on their own server, as docs/hosting.md describes. The code
keeps no Vercel or Supabase path: no `api/index.ts` or `vercel.json`, no Vercel Blob store, no
`@vercel/*` package, and no Supabase Cron job. Files live in `FILES_DIR`. The server polls GitHub
and repeats urgent pushes on its own timers, and `GET /api/github/poll` and `GET /api/urgent/ring`
take only `CRON_SECRET`. This replaces the free hosting of D-003, the Supabase Cron jobs of D-057
and the Blob store of D-123.

Why: one owner runs one server, so the second host was code and rules nobody ran.

Cost: moving back to Vercel means writing that path again. A server that is down sends no
alerts, and one disk holds the database, the files and their nightly dumps.
