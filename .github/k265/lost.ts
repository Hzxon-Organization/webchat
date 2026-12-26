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
const chats = [direct];
for (let i = 1; i < 8; i++) chats.push((await alice.request<{ id: number }>('POST', '/conversations/group', { title: `G${i}`, memberIds: [bot.id], key: await newChatKey(alice, [alice.id, bot.id]) })).id);
await alice.sync();
await bot.sync();
const until = Date.now() + Number(process.argv[2] ?? 45) * 1000;
let rounds = 0;
let lost = 0;
while (Date.now() < until) {
  rounds++;
  await app.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'send:%'");
  // The overlap of 15 seconds holds at most 500 messages, so the earlier rounds must leave it.
  await app.sql.query('UPDATE webchat.messages SET created_at = created_at - 60000 WHERE created_at > $1', [Date.now() - 30000]);
  // One message to each of eight chats at the same time, while Alice checks in again and again.
  let sending = true;
  const sent = Promise.all(chats.map((chat, i) => bot.send(chat, { text: `${rounds}-${i}` }))).then(() => { sending = false; });
  const got = new Set<string>();
  while (sending) for (const m of await alice.sync()) got.add(m.content!.text);
  await sent;
  for (let tries = 0; tries < 20 && got.size < chats.length; tries++) for (const m of await alice.sync()) got.add(m.content!.text);
  if (got.size < chats.length) {
    lost++;
    if (lost <= 3) console.log(`round ${rounds}: 20 check-ins after every send ended, Alice has ${got.size} of ${chats.length} messages`);
  }
}
console.log(`${process.env.GITHUB_ACTIONS ? 'PGlite' : 'Postgres'}: ${rounds} rounds, ${lost} lost a message`);
server.closeAllConnections();
await new Promise<void>((r) => server.close(() => r()));
await app.close();
await fs.rm(home, { recursive: true, force: true });
process.exit(0);
