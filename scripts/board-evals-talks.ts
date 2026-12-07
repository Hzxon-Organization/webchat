// R-103's talks for `npm run eval:board -- --code`: conversations of several turns in a fixture
// repository, with tools, where main already does some of what the owner asks. Each talk runs with
// R-101's search line and without it. The brief is an own conversation's, but the turn runs in the
// adapter's restricted setup: tools in WebChat's sandbox and none of the owner's settings, hooks,
// CLAUDE.md or MCP servers, which would change the answers (D-210).
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { promptBrief, talkRules } from '../agent/briefs.ts';
import type { Ask, Harness, Reply } from '../agent/harness.ts';
import { REPLY } from '../agent/pluginSchemas.ts';
import { BASE, MERGED, TALKS } from './board-evals-cases.ts';

const git = (cwd: string, ...args: string[]) => promisify(execFile)('git', ['-C', cwd, '-c', 'user.name=Eval', '-c', 'user.email=eval@example.com', ...args]);

async function commit(repo: string, files: Record<string, string>, message: string) {
  for (const [file, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(repo, file)), { recursive: true });
    await fs.writeFile(path.join(repo, file), text);
  }
  await git(repo, 'add', '-A');
  await git(repo, 'commit', '-qm', message);
}

// The restricted setup asks before a compound command, and an eval has nobody to answer: allow a
// command, which still runs in the sandbox, so the run measures the brief, not the approvals.
const approve = async (ask: Ask): Promise<Reply> => (ask.kind === 'execute' ? { allow: true } : { allow: false, message: 'Only commands run in this eval.' });

export async function runTalks(harness: Harness, dir: string, model: string | undefined, jobs: number, names: string[]) {
  const origin = path.join(dir, 'origin');
  await fs.mkdir(origin);
  await git(origin, 'init', '-qb', 'main');
  await commit(origin, BASE, 'Post offers and push them');
  await commit(origin, MERGED, 'Snooze groups and expire offers');
  const main = { ref: 'origin/main', tip: (await git(origin, 'rev-parse', 'HEAD')).stdout.trim() };
  // The lines R-101 adds, which the run without the search leaves out.
  const search = talkRules(main).filter((line) => !talkRules().includes(line));
  const brief = (say: string, on: boolean) => promptBrief(say, undefined, 'rantang/app', '', true, main).split('\n').filter((line) => on || !search.includes(line)).join('\n');

  type Job = { talk: (typeof TALKS)[number]; on: boolean };
  async function talk({ talk, on }: Job) {
    // A clone of its own on the owner's branch, which main has moved past since.
    const work = path.join(dir, `${talk.name}-${on ? 'search' : 'none'}`);
    await promisify(execFile)('git', ['clone', '-q', origin, work]);
    await git(work, 'checkout', '-qb', 'work', 'HEAD~1');
    const session = randomUUID();
    const turns = [];
    try {
      for (const [i, { say, file }] of talk.turns.entries()) {
        const steps: string[] = [];
        const started = Date.now();
        const message = i ? `Your owner replies:\n\n${say}` : brief(say, on);
        const answer = (await harness.turn({ cwd: work, session, resume: i > 0, message, schema: REPLY, setup: {}, model, signal: AbortSignal.timeout(600_000), ask: approve, events: (e) => e.kind !== 'text' && e.kind !== 'thinking' && steps.push(e.title) })) as { reply?: string };
        const reply = String(answer.reply ?? '');
        turns.push({ file, reply, named: Object.keys(MERGED).filter((f) => reply.includes(f)), tools: steps.length, main: steps.some((s) => s.includes('origin/main')), seconds: Math.round((Date.now() - started) / 1000) });
      }
    } catch (error) {
      turns.push({ file: undefined, reply: `error: ${(error as Error).message}`, named: [], tools: 0, main: false, seconds: 0, error: true });
    } finally {
      await harness.end!(session);
    }
    return turns;
  }

  const all = TALKS.filter((t) => !names.length || names.includes(t.name)).flatMap((t) => [true, false].map((on): Job => ({ talk: t, on })));
  const results: Array<Awaited<ReturnType<typeof talk>>> = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: jobs }, async () => {
      while (next < all.length) {
        const i = next++;
        results[i] = await talk(all[i]!);
        console.error(`${all[i]!.talk.name} ${all[i]!.on ? 'search' : 'none'}: ${results[i].length} turns`);
      }
    }),
  );
  await fs.writeFile(path.join(dir, 'talks.json'), JSON.stringify(all.map((job, i) => ({ talk: job.talk.name, search: job.on, turns: results[i] })), null, 2));
  console.error(`The answers are in ${path.join(dir, 'talks.json')}.`);

  // A hit names the file on main that does what the turn asks; a wrong name is such a file named where it does not.
  const rows = all.flatMap((job, i) => results[i]!.map((t, n) => ({ ...t, talk: job.talk.name, n: n + 1, on: job.on, hit: !!t.file && t.named.includes(t.file), wrong: t.named.filter((f) => f !== t.file).length })));
  const mean = (ns: number[]) => Math.round(ns.reduce((a, b) => a + b, 0) / (ns.length || 1));
  console.log(`Model: ${model || 'Claude Code’s default'}.\n`);
  console.log('| Talk | Turn | Search line | Work on main | Files named | Searched main | Tool calls | Seconds |\n|---|---|---|---|---|---|---|---|');
  for (const r of rows) console.log(`| ${r.talk} | ${r.n} | ${r.on ? 'yes' : 'no'} | ${r.file ?? '–'} | ${r.named.join(', ') || ('error' in r ? 'error' : '–')} | ${r.main ? 'yes' : 'no'} | ${r.tools} | ${r.seconds} |`);
  console.log('\n| Search line | Turns | Work found | Wrong files | Turns that searched main | Tool calls per turn | Seconds per turn | Errors |\n|---|---|---|---|---|---|---|---|');
  for (const on of [true, false]) {
    const group = rows.filter((r) => r.on === on);
    console.log(`| ${on ? 'yes' : 'no'} | ${group.length} | ${group.filter((r) => r.hit).length}/${group.filter((r) => r.file).length} | ${group.reduce((n, r) => n + r.wrong, 0)} | ${group.filter((r) => r.main).length} | ${mean(group.map((r) => r.tools))} | ${mean(group.map((r) => r.seconds))} | ${group.filter((r) => 'error' in r).length} |`);
  }
}
