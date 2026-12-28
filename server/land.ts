import type { Config } from './config.js';
import type { Db } from './db.js';
import type { LandRow } from './db/rows.js';
import { GithubError, type Github } from './github.js';
import type { MergeMethod } from '../shared/types.js';

export const LAND_TICK_MS = 20_000;
const NO_CHECKS_MS = 2 * 60_000;
/** GitHub may still show a pull request's old head for a moment after a push to its branch. */
const NEW_HEAD_MS = 2 * 60_000;
const PUSHED = 'Someone pushed to it after you pressed Land. Look at the new commits, then press Land again.';

export type Land = ReturnType<typeof createLand>;

export function createLand(db: Db, github: Github, config: Config) {
  let running: Promise<void> | null = null;

  async function leave(row: LandRow, why: string) {
    await db.leaveLand(row.pull_id);
    await tell(row, why);
  }

  const tell = (row: LandRow, why: string) =>
    github.tell(row.user_id, { kind: 'left_line', repo: row.repo, number: row.number, title: row.title, url: row.url, actor: null, detail: why });

  async function look(row: LandRow, now: number) {
    const pull = await github.pull(row.user_id, row.repo, row.number);
    if (pull.state !== 'open') return void (await db.leaveLand(row.pull_id));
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
    if (pull.head !== row.head) return now - row.updated_at < NEW_HEAD_MS ? undefined : leave(row, PUSHED);
    // GitHub's comparison lags behind a push for a moment.
    if (pull.behind === null) return;
    if (pull.behind > 0) {
      if (pull.fork) return leave(row, `It comes from a fork and is behind ${row.base}. Update its branch, then press Land again.`);
      const merged = await github.mergeBase(row.user_id, pull);
      if (merged.parents[0]?.sha !== row.head) return leave(row, PUSHED);
      return db.saveLand({ ...row, head: merged.sha, head_at: now, updated_at: now });
    }
    const failed = pull.checks.filter((c) => c.state === 'failure').map((c) => c.name);
    if (pull.rollup === 'failure' || failed.length) return leave(row, `Its checks failed on the newest ${row.base}${failed.length ? `: ${failed.join(', ')}` : ''}.`);
    if (pull.rollup === 'pending' || pull.checks.some((c) => c.state === 'pending') || (pull.checks.length === 0 && now - row.head_at < NO_CHECKS_MS)) return;
    await github.mergePull(row.user_id, pull.id, { action: 'merge', method: row.method, head: row.head });
    await db.leaveLand(row.pull_id);
  }

  async function step(now: number) {
    for (const row of await db.landFronts()) {
      try {
        await look(row, now);
      } catch (error) {
        if (error instanceof GithubError && !error.retry) await leave(row, error.message);
        else config.logger.warn(`The landing line could not look at ${row.repo}#${row.number}: ${String(error)}`);
      }
    }
  }

  return {
    step: (now = Date.now()) => (running ??= step(now).finally(() => (running = null))),

    async join(userId: number, repo: string, number: number, method: MergeMethod, head: string) {
      const pull = await github.pull(userId, repo, number);
      if (pull.state !== 'open' || pull.draft) return 'Only an open pull request that is ready for review can land.';
      if (pull.queue) return `${pull.base} takes merges through GitHub's merge queue, which tests each one on it already. Use Merge when ready.`;
      if (!pull.methods.includes(method)) return 'The repository does not allow that merge method.';
      if (pull.head !== head) return 'Someone pushed to it since you opened it. Open it again to see the new commits.';
      await db.joinLand({ pull_id: pull.id, repo: pull.repo, base: pull.base, number: pull.number, title: pull.title, url: pull.url, user_id: userId, method, head });
    },

    async leave(userId: number, repo: string, number: number) {
      const row = await db.leaveLand((await github.pull(userId, repo, number)).id);
      if (row && row.user_id !== userId) await tell(row, `${(await db.githubAccount(userId))?.login ?? 'Someone'} took it out of the line.`);
    },
  };
}
