import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { Bench } from '../agent/bench.ts';
import { Plugin } from '../agent/plugin.ts';

// The keyholder's fixes, each on a Plugin whose client, clone and GitHub are stand-ins, so no
// server runs. GitHub's command line answers for acme/app and fails for acme/gone, a repository
// the agent's login lost.
const OWNER = 1;
const BOT = 2;
const CHAT = 5;
const FAKE_GH = `#!/bin/sh
case "$1 $2" in
  "pr list") echo '[]' ;;
  "pr view") case " $* " in *" acme/gone "*) echo 'Could not resolve to a Repository' >&2; exit 1 ;; esac; echo '{"state":"MERGED","headRefOid":"h"}' ;;
esac
`;

let home = '';
const pathBefore = process.env.PATH;
before(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-keyholder-'));
  await fs.mkdir(path.join(home, 'bin'));
  await fs.writeFile(path.join(home, 'bin', 'gh'), FAKE_GH, { mode: 0o755 });
  process.env.PATH = `${path.join(home, 'bin')}${path.delimiter}${pathBefore}`;
});
after(async () => {
  process.env.PATH = pathBefore;
  await fs.rm(home, { recursive: true, force: true });
});

/** A Plugin with one linked harness and a folder for each repository, whose client and clone the test sets. */
async function stubPlugin(repos: string[]) {
  const dataDir = await fs.mkdtemp(path.join(home, 'plugin-'));
  await fs.mkdir(path.join(dataDir, 'laptop'));
  const bench = { refusal: async () => undefined, end: async () => undefined } as unknown as Bench;
  const plugin = new Plugin({ code: '', dataDir, cloneRoot: dataDir, bench });
  const inside = plugin as unknown as { client: unknown; keep: unknown; runs: unknown; watched: unknown[]; harnesses: unknown[]; setup: unknown; folders: Map<string, unknown> };
  inside.harnesses = [{ name: 'Fake' }];
  inside.setup = { choice: { claudeMd: false, skills: [], noAttribution: false, linked: ['Fake'] } };
  inside.folders = new Map(repos.map((repo) => [repo, { repo, dir: dataDir, origin: `https://github.com/${repo}.git` }]));
  return { plugin, inside, dataDir };
}

type Reads = { cardSections: () => Promise<unknown>; sections: () => Promise<unknown> };

/** A client in the owner's direct chat, whose owner has a project for each repository, with its board linked to it. */
function boardClient(repos: string[], reads: Reads) {
  return {
    owner: OWNER,
    id: BOT,
    users: new Map(),
    conversations: new Map([[CHAT, { id: CHAT, type: 'direct', members: [{ userId: OWNER }, { userId: BOT }] }]]),
    projects: repos.map((_, id) => ({ id, name: `Project ${id}`, ownerId: OWNER, memberIds: [OWNER, BOT] })),
    boardDocs: async (id: number) => ({ roadmap: { id: `roadmap-${id}`, version: 1, title: { authorId: OWNER } }, decisions: { id: `decisions-${id}`, version: 1 } }),
    openDoc: async (doc: { id: string }) => ({ repo: repos[Number(doc.id.split('-')[1])] }),
    send: async () => ({ id: 1, clientId: 'sent' }),
    ...reads,
  };
}

/** The agent's own clone, which keeps each copy it commits and fails to fetch `failing`. */
function clone(copies: Array<{ repo: string; files: Record<string, string> }>, failing?: string) {
  return {
    fetch: async (repo: string) => {
      if (repo === failing) throw new Error(`Permission to ${repo} denied.`);
      return { ref: 'origin/main' };
    },
    commitFiles: async (repo: string, { files }: { files: Record<string, string> }) => (copies.push({ repo, files }), true),
    push: async () => undefined,
    ahead: async () => false,
    docFiles: async () => [],
  };
}

const CARD = '### K-3: Totals lag\n\nStatus: Open.';
const DECISION = '### D-001: Keep sums exact\n\nAccepted 2026-11-01.';
const board: Reads = {
  cardSections: async () => [{ id: 'k3', text: CARD, pos: 1, failed: false }],
  sections: async () => [{ id: 'd1', text: DECISION, pos: 1, failed: false }],
};

test('a board read that fails makes no copy, and the next look copies the board as it stands (S-agent-1)', async () => {
  const { plugin, inside } = await stubPlugin(['acme/app']);
  let fails = true;
  const failing = (read: () => Promise<unknown>) => () => (fails ? Promise.reject(new Error('fetch failed')) : read());
  inside.client = boardClient(['acme/app'], { cardSections: failing(board.cardSections), sections: failing(board.sections) });
  const copies: Array<{ repo: string; files: Record<string, string> }> = [];
  inside.keep = clone(copies);
  // The first look reads the board, and the copy is due 10 minutes after it changed.
  const start = Date.now();
  await plugin.syncBoards(start).catch(() => undefined);
  fails = false;
  await plugin.syncBoards(start + 11 * 60_000).catch(() => undefined);
  assert.ok(copies.length > 0, 'the board is copied once it reads');
  for (const { files } of copies) {
    assert.ok(files['docs/roadmap.md']!.includes(CARD), 'no copy drops the roadmap');
    assert.ok(files['docs/decisions.md']!.includes(DECISION), 'no copy drops the decisions');
  }
});

test('a draft GitHub does not answer for leaves the drafts after it watched (AG3)', async () => {
  const { plugin, inside } = await stubPlugin(['acme/gone', 'acme/app']);
  const reports: Array<[number, string]> = [];
  inside.runs = { cancelled: new Set(), running: [], report: async (taken: { message: number }, reply: { kind: string }) => (reports.push([taken.message, reply.kind]), { id: reports.length }) };
  const draft = (number: number, repo: string) => ({ taken: { message: number, conversation: CHAT, card: `K-${number}` }, request: { docId: 'roadmap', section: `k${number}`, card: `K-${number}` }, pull: { repo, number }, harness: 'Fake', head: 'h', fixes: 0, seenHead: '', seenNote: '' });
  const gone = draft(1, 'acme/gone');
  inside.watched = [gone, draft(2, 'acme/app')];
  await plugin.pollPulls().catch(() => undefined);
  assert.deepEqual(reports, [[2, 'merged']], 'the draft after it is seen merged');
  assert.deepEqual(inside.watched, [gone], 'only the draft GitHub does not answer for is still watched');
});

test('a board whose repository fails leaves the boards after it copied (AG3)', async () => {
  const { plugin, inside } = await stubPlugin(['acme/gone', 'acme/app']);
  inside.client = boardClient(['acme/gone', 'acme/app'], board);
  const copies: Array<{ repo: string; files: Record<string, string> }> = [];
  inside.keep = clone(copies, 'acme/gone');
  const start = Date.now();
  await plugin.syncBoards(start).catch(() => undefined);
  await plugin.syncBoards(start + 11 * 60_000).catch(() => undefined);
  assert.deepEqual(copies.map((c) => c.repo), ['acme/app']);
});
