import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../../server/config.ts';
import { AgentClient } from '../../agent/client.ts';
import { newPairingCode } from '../../shared/e2ee.ts';
import { KDF_ROUNDS, PASSWORD, approve, newChatKey } from '../../test/agentHelpers.ts';
import { createTestApp } from '../../test/database.ts';

const home = await fs.mkdtemp(path.join(os.tmpdir(), 'k265-lost-'));
const config = loadConfig({ PGLITE_DIR: ':memory:', INVITE_CODE: 'friends-only', GITHUB_POLL_SECONDS: '0', SESSION_DAYS: '1', FILES_DIR: path.join(home, 'files') });
const app = await createTestApp({ ...config, logger: { info() {}, warn() {}, error() {} } });
const server = http.createServer(app.app);
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const alice = await AgentClient.signUp(path.join(home, 'alice.json'), { server: base, username: 'alice', password: PASSWORD, kdfIterations: KDF_ROUNDS }, 'Alice', 'friends-only');
const code = newPairingCode();
const pairing = AgentClient.pair(path.join(home, 'bot.json'), base, code, 10);
await approve(alice, code, 'Bot');
const bot = await pairing;
await alice.sync();
const direct = (await alice.request<{ id: number }>('POST', '/conversations/direct', { userId: bot.id, key: await newChatKey(alice, [alice.id, bot.id], 'direct') })).id;
const group = (await alice.request<{ id: number }>('POST', '/conversations/group', { title: 'G', memberIds: [bot.id], key: await newChatKey(alice, [alice.id, bot.id]) })).id;
await alice.sync();
await bot.sync();
const until = Date.now() + Number(process.argv[2] ?? 45) * 1000;
let rounds = 0;
let lost = 0;
while (Date.now() < until) {
  rounds++;
  await app.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
  // As in the D-199 test: the state goes to the direct chat while the answer goes to the group, and only the answer is awaited.
  const state = bot.send(direct, { text: `state ${rounds}` });
  await bot.send(group, { text: `answer ${rounds}` });
  const got = new Set<string>();
  for (let tries = 0; tries < 60 && got.size < 2; tries++) for (const m of await alice.sync()) got.add(m.content!.text.split(' ')[0]!);
  await state;
  for (let tries = 0; tries < 20 && got.size < 2; tries++) for (const m of await alice.sync()) got.add(m.content!.text.split(' ')[0]!);
  if (got.size < 2) {
    lost++;
    if (lost <= 3) console.log(`round ${rounds}: 20 check-ins after both sends ended, Alice has only: ${[...got].join(', ') || 'nothing'}`);
  }
}
console.log(`${process.env.GITHUB_ACTIONS ? 'PGlite' : 'Postgres'}: ${rounds} rounds, ${lost} lost a message for good`);
server.closeAllConnections();
await new Promise<void>((r) => server.close(() => r()));
await app.close();
await fs.rm(home, { recursive: true, force: true });
process.exit(0);
