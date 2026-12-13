// The board check's test set (R-098). Each case's card is checked as a draft from the new card form
// and as a run's first turn, with the board in full and as an index (D-206). The briefs, the read
// rounds and the filters are the agent's own. Claude Code answers in its talk-only turn, with no
// tool and none of the owner's setup, so only the brief decides. It calls a paid model, so neither
// CI nor `npm test` runs it (R-100).
//   npm run eval:board -- [--model claude-sonnet-5-5] [--big] [--excerpt 150] [--jobs 4] [case ...]
// `--big` checks the same cases on a board near the budget (R-102).
// With --code it runs R-103's talks in a fixture repository instead, with tools (board-evals-talks.ts),
// and with --big the big board in their brief, to see whether it crowds out R-101's search line:
//   npm run eval:board -- --code [--big] [--model claude-sonnet-5-5] [--runs 3] [--jobs 4] [talk ...]
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { BOARD, afterReads, cardAsk, checkBrief, promptBrief, seenOf } from '../agent/briefs.ts';
import { claudeHarness, onPath } from '../agent/claude.ts';
import { draftsOf, formDrafts, strings } from '../agent/drafts.ts';
import { CHECK, REPLY } from '../agent/pluginSchemas.ts';
import { cardText } from '../shared/board.ts';
import * as big from './board-evals-big.ts';
import * as small from './board-evals-cases.ts';
import { runTalks } from './board-evals-talks.ts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { code: { type: 'boolean' }, runs: { type: 'string', default: '3' }, model: { type: 'string' }, big: { type: 'boolean' }, excerpt: { type: 'string' }, jobs: { type: 'string', default: '4' } } });
if (values.excerpt) BOARD.excerpt = Number(values.excerpt);
const { CASES } = small;
const { CARDS, DECISIONS } = values.big ? big : small;
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'board-evals-'));
// The adapter's settings name the owner's credential variables and secret folders, so they go after the run.
const data = path.join(dir, 'harness');
const harness = claudeHarness(await onPath('claude'), data);
const refused = await harness.refusal();
if (refused) throw new Error(refused);
const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'board-evals-turn-'));
let model = values.model ?? '';
const boardOf = (cards: string[], decisions = DECISIONS) => ({ project: 'Rantang', decisions: decisions.map((text, i) => ({ text, doc: 'decisions', section: `${i}` })), cards: cards.map((text, i) => ({ text, doc: 'roadmap', section: `${i}` })) });
if (values.code) {
  await runTalks(harness, dir, values.model, Number(values.jobs), Number(values.runs), positionals, (extra) => (values.big || extra.length ? boardOf([...CARDS, ...extra]) : undefined));
  await harness.end!();
  await Promise.all([cwd, data].map((folder) => fs.rm(folder, { recursive: true, force: true })));
  process.exit(0);
}

type Job = { c: (typeof CASES)[number]; mode: 'full' | 'index'; kind: 'draft' | 'run' };

async function check({ c, mode, kind }: Job) {
  const run = kind === 'run';
  const card = cardText('R-20', c.title, 'Ready', c.body);
  const [decisions, others] = c.empty ? [[], []] : [DECISIONS, CARDS];
  const cards = run ? [...others, card] : others;
  const board = boardOf(cards, decisions);
  const { items, seen } = await seenOf(board);
  const full = mode === 'full';
  const brief = run
    ? checkBrief('R-20', { branch: 'agent/r-20', worktree: cwd, base: 'origin/main', tip: '0'.repeat(40) }, card, decisions, cards, full)
    : `${promptBrief('Draft this card for the board.', board, undefined, '', false, undefined, full)}\n\n${cardAsk({ kind: 'R', title: c.title, body: c.body })}`;
  const session = randomUUID();
  let [rounds, bytes, tokens] = [0, Buffer.byteLength(brief), 0];
  const about = (a: { context?: number; model?: string }) => {
    tokens = Math.max(tokens, a.context ?? 0);
    model ||= a.model ?? '';
  };
  const ask = (resume: boolean, message: string) =>
    harness.turn({ cwd, session, resume, message, schema: run ? CHECK : REPLY, setup: {}, talk: true, model: values.model, signal: AbortSignal.timeout(600_000), about }) as Promise<Record<string, unknown>>;
  const again = (message: string) => {
    rounds++;
    bytes += Buffer.byteLength(message);
    return ask(true, message);
  };
  try {
    const answer = await afterReads(await ask(false, brief), run ? [...decisions, ...cards] : items.map((i) => i.text), again);
    const draft = formDrafts(draftsOf(answer.drafts, seen, new Set(Object.keys(seen))), 'R')[0];
    // Without related ids, a check names what it found in its words.
    const ids = draft ? (draft.related ?? []).map((r) => r.id) : [...new Set(String(run ? answer.note : answer.reply).match(/\b[DRKQ]-\d{1,6}\b/g))];
    // A form check drafts nothing on an overlap and names it in its reply: a block with a verdict. One that names nothing has none (D-194).
    const got = run ? ({ holds: 'clear', ask: 'ask', stale: 'stale' }[String(answer.outcome)] ?? 'none') : draft ? (draft.verdict ?? 'none') : ids.length ? 'no draft' : 'none';
    const limit = rounds === 2 && strings(answer.read).length + strings(answer.search).length > 0;
    // The owner sees only the reply or the note, so naming the answer's fields or the brief's parts tells them nothing (K-8).
    const words = [...new Set(String(run ? answer.note : answer.reply).match(/\b(drafts|sources|verdict|replaces|index|brief|schema)\b/gi))];
    return { got, ids, rounds, limit, bytes, tokens, words, answer };
  } catch (error) {
    return { got: 'error', ids: [] as string[], rounds, limit: false, bytes, tokens, words: [] as string[], answer: (error as Error).message };
  } finally {
    await harness.end!(session);
  }
}

const jobs = CASES.filter((c) => !positionals.length || positionals.includes(c.name)).flatMap((c) => (c.empty ? (['full'] as const) : (['full', 'index'] as const)).flatMap((mode) => (['draft', 'run'] as const).map((kind): Job => ({ c, mode, kind }))));
const results: Array<Awaited<ReturnType<typeof check>>> = [];
let next = 0;
await Promise.all(
  Array.from({ length: Number(values.jobs) }, async () => {
    while (next < jobs.length) {
      const i = next++;
      results[i] = await check(jobs[i]!);
      console.error(`${jobs[i]!.c.name} ${jobs[i]!.kind} ${jobs[i]!.mode}: ${results[i].got}`);
    }
  }),
);
await harness.end!();
await Promise.all([cwd, data].map((folder) => fs.rm(folder, { recursive: true, force: true })));
await fs.writeFile(path.join(dir, 'answers.json'), JSON.stringify(jobs.map((job, i) => ({ case: job.c.name, kind: job.kind, mode: job.mode, answer: results[i]!.answer })), null, 2));
console.error(`The answers are in ${path.join(dir, 'answers.json')}.`);

// A wrong block is a clear card the check stopped; a miss is a repeat or a conflict it let through (D-194).
// A question lets a run through on its owner's go, so it is a miss on those too, and right only where the case wants one (D-138).
const rows = jobs.map((job, i) => {
  const r = results[i]!;
  // The new card form has no question, so there the card is clear.
  const want = job.c.want === 'ask' && job.kind === 'draft' ? 'clear' : job.c.want;
  const through = r.got === 'clear' || r.got === 'ask';
  const outcome = r.got === 'error' ? 'error' : want === 'clear' || want === 'ask' ? (r.got === want ? 'ok' : through ? 'miss' : 'wrong block') : through ? 'miss' : 'ok';
  return { ...job, ...r, outcome, found: job.c.related.filter((id) => r.ids.includes(id)).length };
});
const mean = (ns: number[]) => Math.round(ns.reduce((a, b) => a + b, 0) / (ns.length || 1));
console.log(`Model: ${model || 'Claude Code’s default'}. Board: Rantang fixture, ${values.big ? 'big' : 'small'}, ${DECISIONS.length + CARDS.length} items. Excerpt: ${BOARD.excerpt} characters.\n`);
console.log('| Case | Check | Board | Want | Got | Outcome | Ids named | Brief words named | Read rounds | Brief bytes | Peak tokens |\n|---|---|---|---|---|---|---|---|---|---|---|');
for (const r of rows) console.log(`| ${r.c.name} | ${r.kind} | ${r.mode} | ${r.c.want} | ${r.got} | ${r.outcome} | ${r.ids.join(', ') || '–'} | ${r.words.join(', ') || '–'} | ${r.rounds}${r.limit ? ' (limit)' : ''} | ${r.bytes} | ${r.tokens} |`);
console.log('\n| Check | Board | Checks | Misses | Wrong blocks | No verdict | Errors | Ids found | Read rounds | At the limit | Bytes per check | Peak tokens per check |\n|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const kind of ['draft', 'run'] as const)
  for (const mode of ['full', 'index'] as const) {
    const group = rows.filter((r) => r.kind === kind && r.mode === mode);
    const count = (outcome: string) => group.filter((r) => r.outcome === outcome).length;
    if (!group.length) continue;
    console.log(`| ${kind} | ${mode} | ${group.length} | ${count('miss')} | ${count('wrong block')} | ${group.filter((r) => r.got === 'none').length} | ${count('error')} | ${group.reduce((n, r) => n + r.found, 0)}/${group.reduce((n, r) => n + r.c.related.length, 0)} | ${group.reduce((n, r) => n + r.rounds, 0)} | ${group.filter((r) => r.limit).length} | ${mean(group.map((r) => r.bytes))} | ${mean(group.map((r) => r.tokens))} |`);
  }
