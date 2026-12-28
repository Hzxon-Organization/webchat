import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import http, { type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { AgentClient, type OpenedMessage } from '../agent/client.ts';
import { repoHome } from '../agent/keep.ts';
import { Permits } from '../agent/permits.ts';
import { checkHash } from '../shared/board.ts';
import { chatKeyId, newChatKeyBytes, newKeyId, pairingId, pairingProof, permitHash, wrapChatKey } from '../shared/e2ee.ts';
import type { DocDTO, FirstChatKeyInput, PairingDTO, PermitDTO, RunDTO, RunRequest, UserDTO } from '../shared/types.ts';
import { fakeRoom, testLayout } from './fakeRoom.ts';
import { FAKE_CLAUDE, FAKE_CODEX } from './fakes.ts';
import type { WebChatApp } from '../server/app.ts';

export interface World {
  instance: WebChatApp;
  server: Server;
  baseUrl: string;
  home: string;
  alice: AgentClient;
  bot: AgentClient;
  carol: AgentClient;
  botFile: string;
  projectId: number;
  generalId: number;
  roadmap: DocDTO;
  cardId: string;
  cardText: string;
  runOf: (extra?: Partial<RunRequest>) => Promise<RunDTO>;
  k2: string;
  k2Text: string;
  runOfK2: () => Promise<RunDTO>;
}


export const KDF_ROUNDS = 1000;
export const clearLine = (title: string, body = '') => `Checked: 2026-12-03, clear, text ${checkHash(title, body)}. Read the board.`;
export const K7 = `### K-7: Sums are off by one\n\nStatus: Open.\n\n${clearLine('Sums are off by one')}`;
export const sh = promisify(execFile);
export const git = (dir: string, ...args: string[]) => sh('git', ['-C', dir, '-c', 'user.name=Claude', '-c', 'user.email=claude@example.com', ...args]);
export const markFile = (dataDir: string, repo: string) => path.join(repoHome(dataDir, repo), 'connected');
export const connect = async (dataDir: string, repo: string, dir: string) => {
  await fs.mkdir(path.dirname(markFile(dataDir, repo)), { recursive: true });
  await fs.writeFile(markFile(dataDir, repo), dir);
};
export const disconnect = (dataDir: string, repo: string) => fs.rm(markFile(dataDir, repo), { force: true });

export const FAKE_GH = `#!/bin/sh
case "$*" in "auth status"*) exit 0;; "api user"*) echo alice; exit 0;; esac
for arg; do set -- "$@" --data-urlencode "arg=$arg"; shift; done
curl -sf --unix-socket "$FAKE_GH_STATE.sock" "$@" http://gh/ || { echo "The fake gh got no answer. Did the test call serveGh?" >&2; exit 1; }
`;

export async function serveGh(stateFile: string) {
  const server = http.createServer(async (req, res) => {
    const args = new URLSearchParams(await text(req)).getAll('arg');
    await answerGh(stateFile, args).then((said) => res.end(said && `${said}\n`), (error) => {
      console.error('The fake gh failed:', args, error);
      res.writeHead(500).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(`${stateFile}.sock`, resolve));
  server.unref();
}

async function answerGh(stateFile: string, args: string[]) {
  const state = JSON.parse(readFileSync(stateFile, 'utf8'));
  const flag = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const save = () => writeFileSync(stateFile, JSON.stringify(state));
  const inOrigin = async (...command: string[]) => (await sh('git', ['--git-dir', state.origin, ...command])).stdout.trim();
  const [group, verb, id] = args;
  if (group === 'run') return 'FAIL test/sum.test.js: expected 3, got 4';
  if (group === 'api') return verb!.endsWith('/permission') ? '{"permission":"write"}' : '[]';
  if (group !== 'pr') return '';
  const pull = state.pulls[Number(id) - 1];
  if (verb === 'create') {
    state.pulls.push({ head: flag('--head'), base: flag('--base'), draft: args.includes('--draft'), title: flag('--title'), body: flag('--body') });
    save();
    return `https://github.com/${flag('--repo')}/pull/${state.pulls.length}`;
  }
  if (verb === 'close') {
    pull.closed = flag('--comment');
    save();
  }
  if (verb === 'edit') {
    pull.edited = { title: flag('--title'), body: flag('--body') };
    save();
  }
  if (verb === 'view' && flag('--json') === 'state') return JSON.stringify({ state: state.landed?.[id!] ?? 'OPEN' });
  if (verb === 'view' && flag('--jq') === '.body') return pull.edited?.body ?? pull.body;
  if (verb === 'view') {
    const head = await inOrigin('rev-parse', `refs/heads/${pull.head}`);
    return JSON.stringify({ state: 'OPEN', isDraft: true, headRefOid: head, mergeable: 'MERGEABLE', statusCheckRollup: [], reviews: [], comments: [], ...pull.view });
  }
  if (verb === 'list' && flag('--state') === 'merged') return JSON.stringify(state.merged ?? []);
  if (verb === 'list' && flag('--state') === 'all') {
    const mine = state.pulls.map(async ({ head }: { head: string }, i: number) => head === flag('--head') && ({ number: i + 1, headRefName: head, headRefOid: await inOrigin('rev-parse', `refs/heads/${head}`), state: state.landed?.[i + 1] ?? 'OPEN', closedAt: state.landed?.[i + 1] ? new Date().toISOString() : null, isCrossRepository: false }));
    return JSON.stringify([...(state.open ?? []), ...(await Promise.all(mine)).reverse()].filter((p) => p.headRefName === flag('--head')));
  }
  if (verb === 'list') {
    const changed = async (p: { head: string }) => (await inOrigin('diff', '--name-only', `main...${p.head}`)).split('\n').filter(Boolean).map((path) => ({ path }));
    const mine = [];
    for (const [i, p] of state.pulls.entries())
      if (!state.files || !(p.closed || p.gone)) mine.push({ number: i + 1, title: '', headRefName: p.head, ...(state.files && { body: p.edited?.body ?? p.body, files: await changed(p) }) });
    const all = [...(state.open ?? []).map((p: object) => ({ headRefName: '', ...p })), ...mine];
    return JSON.stringify(all.filter((p) => !args.includes('--head') || p.headRefName === flag('--head')));
  }
  return '';
}
// The form in which agy 1.6.2 sent each call of its ask_question on 2026-12-24.
export function askQuestion(...questions: Array<[question: string, options: string[], several?: true]>) {
  const fields = questions.flatMap(([title, options, several], i) => {
    const choices = options.map((option, n) => ({ const: `${n + 1}`, title: option }));
    return [
      [`q${i + 1}`, several ? { type: 'array', title, items: { anyOf: choices } } : { type: 'string', title, oneOf: choices }],
      [`q${i + 1}_other`, { type: 'string', title: 'Other', description: `Optional free-form answer to: ${title}` }],
    ];
  });
  return { mode: 'form', message: `The agent has ${questions.length > 1 ? `${questions.length} questions` : 'a question'}.`, requestedSchema: { type: 'object', properties: Object.fromEntries(fields) } };
}

/** Permits whose owner answers each card with Allow for this run. */
export function grantingPermits(sent: (text: string, permit?: PermitDTO) => void) {
  let open: Extract<PermitDTO, { kind: 'question' }>;
  const client = {
    send: async (_chat: number, { text, permit }: { text: string; permit?: PermitDTO }) => {
      if (permit?.kind === 'question') open = permit;
      sent(text, permit);
      return { clientId: 'card' };
    },
    remember: () => true,
  } as unknown as AgentClient;
  const permits: Permits = new Permits(client, () => true, async () => {
    if (!permits.waiting('chat:root')) return;
    const permit: PermitDTO = { kind: 'answer', to: 'card', decision: 'run', seen: await permitHash(open), sentAt: Date.now() };
    await permits.answer({ conversationId: 7, content: { text: '', permit } } as OpenedMessage);
  });
  return permits;
}

export const PASSWORD = 'correct horse battery';

export const wrapFor = (client: AgentClient, memberIds: number[], raw: Uint8Array<ArrayBuffer>, keyId: string, chat: number) =>
  Promise.all(memberIds.map(async (userId) => ({ userId, ...(await wrapChatKey(raw, client, { id: userId, dh: client.keysOf(userId)!.dh }, keyId, chat)) })));

export async function newChatKey(client: AgentClient, memberIds: number[], type?: 'direct'): Promise<FirstChatKeyInput> {
  const raw = newChatKeyBytes();
  const keyId = type ? await chatKeyId(raw, type, memberIds) : newKeyId();
  const { id: conversationId } = await client.request<{ id: number }>('POST', '/conversations/ids');
  return { conversationId, keyId, wrappedKeys: await wrapFor(client, memberIds, raw, keyId, conversationId) };
}

export async function withEnv<T>(vars: Record<string, string>, work: () => Promise<T>) {
  const restore = setEnv(vars);
  try {
    return await work();
  } finally {
    restore();
  }
}

process.env.FAKE_ENV_FILE = path.join(os.tmpdir(), `webchat-fake-env-${process.pid}.json`);
export const syncFakes = () => writeFileSync(process.env.FAKE_ENV_FILE!, JSON.stringify(Object.fromEntries(Object.entries(process.env).filter(([name]) => name.startsWith('FAKE_')))));

export function setEnv(vars: Record<string, string>) {
  const saved = Object.entries(vars).map(([name]) => [name, process.env[name]] as const);
  Object.assign(process.env, vars);
  syncFakes();
  return () => {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    syncFakes();
  };
}

export async function waitFor(what: string, done: () => boolean | Promise<boolean>) {
  for (let tries = 0; tries < 1000 && !(await done()); tries++) await sleep(10);
  assert.ok(await done(), what);
}

export function datesFromNow() {
  const today = () => new Date().toISOString().slice(0, 10);
  const firstDay = today();
  return (text: string) => {
    const [date] = text.match(/\d{4}-\d\d-\d\d/)!;
    assert.ok(firstDay <= date && date <= today(), `the agent wrote a day of this run: ${text}`);
    return date;
  };
}

export async function approve(owner: AgentClient, code: string, displayName: string, proof?: string) {
  const id = await pairingId(code);
  let pairing: PairingDTO | undefined;
  while (!(pairing = await owner.api.request<PairingDTO | undefined>('GET', `/pairings/${id}`))) await sleep(10);
  assert.equal(pairing.proof, await pairingProof(code, pairing.keys), 'the keys came with the code');
  proof ??= await pairingProof(code, pairing.keys, { id: owner.id, keys: owner.identity.publicKeys });
  return owner.request<UserDTO>('POST', `/pairings/${id}/approve`, { displayName, proof });
}

export async function fakeLaptop(dir: string) {
  const [bin, laptopHome, agentHome, log, ghState] = ['bin', 'home', 'home/.webchat', 'services.log', 'gh.json'].map((name) => path.join(dir, name));
  await fs.mkdir(bin);
  await fs.mkdir(laptopHome);
  await fs.writeFile(ghState, JSON.stringify({ pulls: [] }));
  const fake = (name: string, body: string) => fs.writeFile(path.join(bin, name), body, { mode: 0o755 });
  const service = `#!/bin/sh\necho "$(basename "$0") $*" >> "${log}"\ncase "$*" in *"print "*) echo "state = running";; *is-active*) echo active;; esac\n`;
  for (const name of ['launchctl', 'systemctl']) await fake(name, service);
  await fake('git', '#!/bin/sh\n');
  await fake('sudo', `#!/bin/sh\necho "sudo $*" >> "${log}"\nexit 1\n`);
  await fake('gh', FAKE_GH);
  await fake('claude', FAKE_CLAUDE);
  await fake('codex', FAKE_CODEX);
  await fake('shell', `#!/bin/sh\nprintf '%s%s%s' __webchat_path__ "$PATH" __webchat_path__\n`);
  const restore = setEnv({
    HOME: laptopHome,
    XDG_CONFIG_HOME: path.join(laptopHome, '.config'),
    SHELL: path.join(bin, 'shell'),
    PATH: [bin, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter),
    FAKE_GH_STATE: ghState,
  });
  const program = path.join(dir, 'webchat-agent');
  await fs.writeFile(program, 'the program', { mode: 0o755 });
  const layout = testLayout(dir, path.join(bin, 'git'));
  const unitFile = process.platform === 'darwin' ? path.join(laptopHome, 'Library/LaunchAgents/webchat-agent.plist') : path.join(laptopHome, '.config/systemd/user/webchat-agent.service');
  return { bin, laptopHome, agentHome, log, restore, program, layout, room: fakeRoom(layout), unitFile };
}

