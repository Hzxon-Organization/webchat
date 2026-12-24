import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe } from 'node:test';
import { loadConfig } from '../server/config.ts';
import { briefText, type RunRequest, type RunDTO } from '../shared/types.ts';
import { textHash } from '../shared/e2ee.ts';
import { AgentClient } from '../agent/client.ts';
import { newPairingCode } from '../shared/e2ee.ts';
import type { CreateProjectResponse } from '../shared/types.ts';
import { KDF_ROUNDS, PASSWORD, approve, newChatKey, type World } from './agentHelpers.ts';
import { createTestApp } from './database.ts';
import { SANDBOX } from '../agent/harness.ts';
import { BOARD } from '../agent/briefs.ts';
import { TERMINAL } from '../shared/types.ts';
import { GROUPS } from '../shared/types.ts';

SANDBOX.on = true;
TERMINAL.on = true;
GROUPS.on = true;
BOARD.budget = 0;

// Under --test-force-exit, node exits once every test it knows has ended, so a test that a module registers
// as it loads, outside its default export, can end the run before the others start.
const modules = (await fs.readdir(import.meta.dirname)).filter((file) => /^agent\w+\.ts$/.test(file)).sort();
const features = (await Promise.all(modules.map(async (file) => [file.slice(5, -3), (await import(`./${file}`)).default as ((w: World) => void) | undefined] as const))).filter(
  (feature): feature is readonly [string, (w: World) => void] => !!feature[1],
);

describe('agent client (R-027)', () => {
  const w = {
    cardText: '### K-1: Pushes with bad keys\n\nStatus: Open.\n\nSeen: on a phone.',
    k2: '',
    k2Text: '### K-2: Sums are off\n\nStatus: Open.',
  } as World;
  w.runOf = async (extra: Partial<RunRequest> = {}): Promise<RunDTO> => ({
    kind: 'request',
    card: 'K-1',
    title: 'Pushes with bad keys',
    docId: w.roadmap.id,
    section: w.cardId,
    runtime: w.bot.id,
    sentAt: Date.now(),
    hash: await textHash(briefText((await w.alice.sections(w.roadmap)).find((c) => c.id === w.cardId)?.text ?? '', [])),
    ...extra,
  });
  w.runOfK2 = async () => w.runOf({ card: 'K-2', title: 'Sums are off', section: w.k2, hash: await textHash(briefText(w.k2Text, [])) });

  before(async () => {
    // A short folder on macOS, whose own temp folder is 49 bytes long: nodejs.org's Node cannot listen on
    // a socket path over 103 bytes, and the tests' sockets sit several folders below this one.
    w.home = await fs.mkdtemp(path.join(process.platform === 'darwin' ? '/tmp' : os.tmpdir(), 'webchat-agent-'));
    const config = loadConfig({ PGLITE_DIR: ':memory:', INVITE_CODE: 'friends-only', GITHUB_POLL_SECONDS: '0', SESSION_DAYS: '1', FILES_DIR: path.join(w.home, 'files') });
    w.instance = await createTestApp({ ...config, logger: { info() {}, warn() {}, error() {} } });
    w.server = http.createServer(w.instance.app);
    await new Promise<void>((resolve) => w.server.listen(0, '127.0.0.1', resolve));
    w.baseUrl = `http://127.0.0.1:${(w.server.address() as AddressInfo).port}`;
    w.botFile = path.join(w.home, 'bot', 'account.json');

    w.alice = await AgentClient.signUp(path.join(w.home, 'alice.json'), { server: w.baseUrl, username: 'alice', password: PASSWORD, kdfIterations: KDF_ROUNDS }, 'Alice', 'friends-only');
    const code = newPairingCode();
    const pairing = AgentClient.pair(w.botFile, w.baseUrl, code, 10);
    await approve(w.alice, code, 'Bot');
    w.bot = await pairing;
    w.carol = await AgentClient.signUp(path.join(w.home, 'carol.json'), { server: w.baseUrl, username: 'carol', password: PASSWORD, kdfIterations: KDF_ROUNDS }, 'Carol', 'friends-only');
    await w.alice.sync();
    const key = await newChatKey(w.alice, [w.alice.id, w.bot.id, w.carol.id]);
    const created = await w.alice.request<CreateProjectResponse>('POST', '/projects', { name: 'Capstone', memberIds: [w.bot.id, w.carol.id], key });
    w.projectId = created.project.id;
    w.generalId = created.channel.id;
    await w.alice.sync();
  });

  after(async () => {
    await new Promise<void>((resolve) => w.server?.close(() => resolve()));
    await w.instance?.close();
    await fs.rm(w.home, { recursive: true, force: true });
  });

  for (const [name, register] of features) describe(name, () => register(w));
});
