// The landing line (R-112): pull requests sent to Land merge one at a time for each repository and
// base, each tested on the newest base first. A repository on a personal account has no merge
// queue (D-204), so a merge from the merge box rests on checks that ran against an older base.
//
// The server's timer looks at the front of each line. When the base moved, it asks GitHub to merge
// the base into the branch, and waits for the checks on that new head. Once they pass, it merges
// exactly that head with the token of whoever pressed Land, so GitHub's rules decide, as for Merge
// (D-202). Anything else takes it out of the line, and tells them why.
import type { Config } from './config.js';
import type { Db } from './db.js';
import type { LandRow } from './db/rows.js';
import { GithubError, type Github } from './github.js';
import type { MergeMethod } from '../shared/types.js';

/** How often server/index.ts runs the line. */
export const LAND_TICK_MS = 20_000;
/** A head with no checks lands only after this long, so checks that start late still count. */
const NO_CHECKS_MS = 2 * 60_000;
/** GitHub updates a branch in the background, so the line asks again only after this long. */
const UPDATE_WAIT_MS = 2 * 60_000;

export type Land = ReturnType<typeof createLand>;

export function createLand(db: Db, github: Github, config: Config) {
  let running: Promise<void> | null = null;

  async function leave(row: LandRow, why: string) {
    await db.leaveLand(row.pull_id);
    await github.tell(row.user_id, { kind: 'left_line', repo: row.repo, number: row.number, title: row.title, url: row.url, actor: null, detail: why });
  }

  /** One look at the front of a line: it waits, takes a step, or leaves the line. */
  async function look(row: LandRow, now: number) {
    const pull = await github.pull(row.user_id, row.repo, row.number);
    // Merged or closed on GitHub: nothing is left to do.
    if (pull.state !== 'open') return db.leaveLand(row.pull_id);
    const refusal = (
      [
        [pull.draft, 'It is a draft again.'],
        [pull.base !== row.base, `It merges into ${pull.base} now.`],
        [pull.queue, `${row.base} takes merges through GitHub's merge queue now.`],
        [pull.conflicts, `It conflicts with ${row.base}.`],
        // GitHub names a decision only when its rules ask for a review, so the merge would fail.
        [pull.review === 'review_required' || pull.review === 'changes_requested', 'GitHub still waits for an approving review.'],
      ] as const
    ).find(([holds]) => holds);
    if (refusal) return leave(row, refusal[1]);
    // GitHub's comparison lags behind a push for a moment.
    if (pull.behind === null) return;
    if (pull.behind > 0) {
      if (now - row.updated_at < UPDATE_WAIT_MS) return;
      await github.mergePull(row.user_id, pull.id, { action: 'update', head: pull.head });
      return db.saveLand({ ...row, updated_at: now });
    }
    if (pull.head !== row.head) {
      row = { ...row, head: pull.head, head_at: now };
      await db.saveLand(row);
    }
    const failed = pull.checks.filter((c) => c.state === 'failure').map((c) => c.name);
    if (failed.length) return leave(row, `Its checks failed on the newest ${row.base}: ${failed.join(', ')}.`);
    if (pull.checks.some((c) => c.state === 'pending') || (pull.checks.length === 0 && now - row.head_at < NO_CHECKS_MS)) return;
    await github.mergePull(row.user_id, pull.id, { action: 'merge', method: row.method, head: pull.head });
    await db.leaveLand(row.pull_id);
  }

  async function step(now: number) {
    for (const row of await db.landFronts()) {
      try {
        await look(row, now);
      } catch (error) {
        // GitHub's refusal takes it out with GitHub's words; a GitHub that did not answer gets another look.
        if (error instanceof GithubError && !error.retry) await leave(row, error.message);
        else config.logger.warn(`The landing line could not look at ${row.repo}#${row.number}: ${String(error)}`);
      }
    }
  }

  return {
    /** Looks at the front of every line, one look at a time, so a slow GitHub never runs two at once. */
    step: (now = Date.now()) => (running ??= step(now).finally(() => (running = null))),

    /** Puts a pull request at the end of its line, read with the token of whoever pressed Land. Returns why it cannot land, if it cannot. */
    async join(userId: number, repo: string, number: number, method: MergeMethod) {
      const pull = await github.pull(userId, repo, number);
      if (pull.state !== 'open' || pull.draft) return 'Only an open pull request that is ready for review can land.';
      if (pull.queue) return `${pull.base} takes merges through GitHub's merge queue, which tests each one on it already. Use Merge when ready.`;
      if (!pull.methods.includes(method)) return 'The repository does not allow that merge method.';
      await db.joinLand({ pull_id: pull.id, repo: pull.repo, base: pull.base, number: pull.number, title: pull.title, url: pull.url, user_id: userId, method });
    },

    /** Takes a pull request out of its line, for anyone whose token sees it. */
    async leave(userId: number, repo: string, number: number) {
      await db.leaveLand((await github.pull(userId, repo, number)).id);
    },
  };
}
