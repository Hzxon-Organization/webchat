---
paths:
  - "server/github.ts"
  - "server/githubApp.ts"
  - "server/land.ts"
  - "server/api/github.ts"
  - "server/db/github.ts"
  - "shared/github.ts"
  - "client/src/github.ts"
  - "test/github.test.ts"
  - "test/githubGrants.test.ts"
  - "client/src/components/GithubView.tsx"
  - "client/src/components/PullDetails.tsx"
  - "shared/types/github.ts"
  - "test/repoName.test.ts"
---
# GitHub connector and GitHub App

Each line is a constraint the code cannot state on its own. The number names the decision in
docs/decisions.md that explains it.

- The GitHub token is stored AES-256-GCM encrypted under a key derived from `GITHUB_CLIENT_SECRET` (D-033).
- Revoke the token of each row that a write deletes or replaces, from what that statement returns, never a row read before it: a sign-in can commit in between (D-033).
- Deleting a grant ends every token of that person on GitHub, so `revoke` does it only when no other WebChat account uses that GitHub account. Else, and when GitHub never said whose token it is, it deletes only the token (D-033).
- A poll saves an error only while the connection still has the token it used, since a new sign-in ends that token (D-033).
- A disconnect, a sign-in and the deletion of an account write `github_accounts` before `github_events` and `land_line`, so two at once cannot deadlock (D-033).
- GitHub linking never replaces the password sign-in; the encryption keys come from the password (D-032).
- The connector stays hidden until `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` are set (D-032).
- Polls of one account are at least 60 seconds apart for tabs, 10 for a refresh, 55 for scheduled runs (D-034).
- One poll pushes at most three events, the most important ones (D-034).
- A reply in a review thread is itself a review submitted as "Comment", so the newest one is often the user's own. Compare every new one, not only the last (D-034).
- Each list of the user's own pull requests holds at most 30, from github.com only (D-034).
- A poll reads a linked repository's open pull requests before its finished ones, so one that merges in between is in both lists, never in neither. The page keeps each poll's finished ones, so no gap opens before the pages Show more loads (D-189).
- `GET /api/github/poll` requires `CRON_SECRET` (D-034).
- "Alerts with every tab closed" holds only while `pollAll`'s last recorded start is under 10 minutes old (D-057).
- A shared pull request card rides in the encrypted `pull` field of a normal message; the page rebuilds its link and drops the card if it differs (D-042).
- GitHub posts nothing into a channel. Cards from before are kind "github", senderless plain JSON shown "Not encrypted"; pages rebuild their link from repository and number (D-264).
- A repository link is accepted only from the owner's app sign-in listing, for a repository whose `permissions` there say `admin` or `maintain`, within half an hour, and that token is revoked at once (D-050).
- Do not query a team's review request without `read:org`; GitHub refuses the whole poll (D-050).
- `hiddenOrganizations` reads GitHub's FORBIDDEN error text, so a reworded message breaks the banner (D-060).
- A merge from a pull request's details uses the clicker's own token and adds no gate of its own: GitHub's rules decide. The agent merges or marks ready only when its owner's words ask, with their own `gh` (D-202, D-257).
- The merge box says how the checks stand from `rollup`, GitHub's word on all of them, never from `checks`, which holds the first 50. `UNSTABLE` also stands beside required checks that passed, so no line says that GitHub requires none (K-159).
- A merge, a Merge when ready and a Land send the head the page showed. GitHub checks it for Merge when ready only at the click, and keeps that on when someone with write access pushes later (D-202, D-238).
- A review from a pull request's details uses the viewer's own token, compares the head commit with GitHub's first, and has its own rate limit (D-202).
- A pull request's patches pass through `pullFiles` with the viewer's own token and a rate limit of their own, and never reach the database or the log. GitHub's list of files does not name the head, and a deleted file's links name the base, so ask for the head after the list: a push in between then shows as moved (D-397).
- Land merges only the front of its line, with the presser's token, and only the commit they saw or the line's own merge of the base into it, known by its first parent. A base with GitHub's merge queue gets no Land. A failed or running check counts when either `checks` or `rollup` has it: `checks` holds the first 50, and GitHub documents no rule for `rollup` (K-293). A pull request leaves the line with a `left_line` event that says why; a request that failed in transit (`retry`) keeps its place (D-238).
