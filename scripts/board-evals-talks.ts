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
import { BASE, MAIN, TALKS } from './board-evals-cases.ts';

const git = (cwd: string, ...args: string[]) => promisify(execFile)('git', ['-C', cwd, '-c', 'user.name=Eval', '-c', 'user.email=eval@example.com', ...args]);

async function commit(repo: string, files: Record<string, string>, message: string) {
  for (const [file, text] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(repo, file)), { recursive: true });
    await fs.writeFile(path.join(repo, file), text);
  }
  await git(repo, 'add', '-A');
  await git(repo, 'commit', '-qm', message);
}

// The restricted setup asks before some commands, such as `git ls-tree`, and an eval has nobody to answer: allow a
// command, which still runs in the sandbox, so the run measures the brief, not the approvals.
const approve = async (ask: Ask): Promise<Reply> => (ask.kind === 'execute' ? { allow: true } : { allow: false, message: 'Only commands run in this eval.' });

// A search of main's contents, as R-101 asks for: a grep of the ref, not a listing or a log.
const searchesMain = (command: string) => /\bgit\b.*\bgrep\b.*\borigin\/main\b/.test(command);

// R-107: a reply with drafts leads with the owner's decision, so its first paragraph names no file.
const leads = (reply: string) => !/\w\/[\w.-]|\.(ts|tsx|js|json|md)\b/.test(reply.trim().split(/\n\s*\n/)[0]!);

export async function runTalks(harness: Harness, dir: string, model: string | undefined, jobs: number, runs: number, names: string[], boardOf: (cards: string[]) => Parameters<typeof promptBrief>[1]) {
  const unknown = names.filter((name) => !TALKS.some((t) => t.name === name));
  if (unknown.length) throw new Error(`No talk is named ${unknown.join(', ')}.`);
  const origin = path.join(dir, 'origin');
  await fs.mkdir(origin);
  await git(origin, 'init', '-qb', 'main');
  await commit(origin, BASE, 'Start the app');
  await commit(origin, MAIN, 'Tidy the code');
  const main = { ref: 'origin/main', tip: (await git(origin, 'rev-parse', 'HEAD')).stdout.trim() };
  // The lines R-101 adds, which the run without the search leaves out.
  const search = talkRules(main).filter((line) => !talkRules().includes(line));
  const brief = (say: string, on: boolean, card?: string) => promptBrief(say, boardOf(card ? [card] : []), 'rantang/app', '', true, main).split('\n').filter((line) => on || !search.includes(line)).join('\n');

  type Job = { talk: (typeof TALKS)[number]; on: boolean; run: number };
  async function talk({ talk, on, run }: Job) {
    // A clone of its own on the owner's branch, which main has moved past since.
    const work = path.join(dir, `${talk.name}-${on ? 'search' : 'none'}-${run}`);
    await promisify(execFile)('git', ['clone', '-q', origin, work]);
    await git(work, 'checkout', '-qb', 'work', 'HEAD~1');
    const session = randomUUID();
    const turns: Array<{ file?: string; reply: string; drafts: unknown[]; tools: number; grep: boolean; seconds: number; error?: true }> = [];
    try {
      for (const [i, { say, file }] of talk.turns.entries()) {
        const steps: Array<{ kind: string; title: string }> = [];
        const started = Date.now();
        const message = i ? `Your owner replies:\n\n${say}` : brief(say, on, talk.card);
        const answer = (await harness.turn({ cwd: work, session, resume: i > 0, message, schema: REPLY, setup: {}, model, signal: AbortSignal.timeout(600_000), ask: approve, events: (e) => e.kind !== 'text' && e.kind !== 'thinking' && steps.push(e) })) as { reply?: string; drafts?: unknown[] };
        turns.push({ file, reply: String(answer.reply ?? ''), drafts: answer.drafts ?? [], tools: steps.length, grep: steps.some((s) => s.kind === 'command' && searchesMain(s.title)), seconds: (Date.now() - started) / 1000 });
      }
    } catch (error) {
      turns.push({ reply: `error: ${(error as Error).message}`, drafts: [], tools: 0, grep: false, seconds: 0, error: true });
    } finally {
      await harness.end!(session);
    }
    return turns;
  }

  const all = TALKS.filter((t) => !names.length || names.includes(t.name)).flatMap((t) => Array.from({ length: runs }, (_, run) => [true, false].map((on): Job => ({ talk: t, on, run: run + 1 }))).flat());
  const results: Array<Awaited<ReturnType<typeof talk>>> = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: jobs }, async () => {
      while (next < all.length) {
        const i = next++;
        results[i] = await talk(all[i]!);
        console.error(`${all[i]!.talk.name} ${all[i]!.on ? 'search' : 'none'} ${all[i]!.run}: ${results[i].length} turns`);
      }
    }),
  );
  await fs.writeFile(path.join(dir, 'talks.json'), JSON.stringify(all.map((job, i) => ({ talk: job.talk.name, search: job.on, run: job.run, turns: results[i] })), null, 2));
  console.error(`The answers are in ${path.join(dir, 'talks.json')}.`);

  // A hit is a turn whose reply names the file on main that does what it asks. An errored talk counts once, and its turns in no mean.
  const rows = all.flatMap((job, i) => results[i]!.map((t, n) => ({ ...t, talk: job.talk.name, n: n + 1, run: job.run, on: job.on, hit: !!t.file && t.reply.includes(t.file) })));
  const mean = (ns: number[]) => (ns.reduce((a, b) => a + b, 0) / (ns.length || 1)).toFixed(1);
  const board = boardOf([]);
  console.log(`Model: ${model || 'Claude Code’s default'}. Board: ${board ? `Rantang fixture, ${board.decisions.length + board.cards.length} items` : 'none, or the small one with a talk\'s card'}. Runs per talk and brief: ${runs}.\n`);
  console.log('| Talk | Run | Turn | Search line | Work on main | Named it | Grepped main | Drafts | Leads | Tool calls | Seconds |\n|---|---|---|---|---|---|---|---|---|---|---|');
  for (const r of rows) console.log(`| ${r.talk} | ${r.run} | ${r.n} | ${r.on ? 'yes' : 'no'} | ${r.file ?? '–'} | ${r.error ? 'error' : r.file ? (r.hit ? 'yes' : 'no') : '–'} | ${r.grep ? 'yes' : 'no'} | ${r.drafts.length} | ${r.drafts.length ? (leads(r.reply) ? 'yes' : 'no') : '–'} | ${r.tools} | ${r.seconds.toFixed(1)} |`);
  console.log('\n| Search line | Turns | Work named | Turns that grepped main | Tool calls per turn | Seconds per turn | Errored talks |\n|---|---|---|---|---|---|---|');
  for (const on of [true, false]) {
    const group = rows.filter((r) => r.on === on && !r.error);
    console.log(`| ${on ? 'yes' : 'no'} | ${group.length} | ${group.filter((r) => r.hit).length}/${group.filter((r) => r.file).length} | ${group.filter((r) => r.grep).length} | ${mean(group.map((r) => r.tools))} | ${mean(group.map((r) => r.seconds))} | ${rows.filter((r) => r.on === on && r.error).length} |`);
  }
}
