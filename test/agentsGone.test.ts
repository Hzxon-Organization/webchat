import './fakeBrowser.ts';
import './fakeDisk.ts';
import assert from 'node:assert/strict';
import http from 'node:http';
import { registerHooks } from 'node:module';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import type { WebChatApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import { openDb, type Db } from '../server/db.ts';
import { cardText } from '../shared/board.ts';
import { deriveAccountSecrets } from '../shared/e2ee.ts';
import type { BootstrapDTO, ConfigDTO, ConversationDTO, CreateProjectResponse, MessageDTO } from '../shared/types.ts';
import { createTestApp } from './database.ts';
import { Person } from './person.ts';

registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context);
    const { search } = new URL(context.parentURL ?? 'file:///');
    return search.startsWith('?tab=') && /\/client\/src\/.*\.tsx?$/.test(found.url) ? { ...found, url: found.url + search } : found;
  },
});

const noop = () => undefined;
Object.assign((globalThis as unknown as { document: object }).document, { getElementById: () => null });
Object.assign(navigator, { sendBeacon: () => true });
Object.assign(globalThis, { location: { search: '', pathname: '/', reload: noop } });

const PASSWORD = 'correct horse battery';
const cookies = new Map<string, string>();
const realFetch = globalThis.fetch;
let base = '';
globalThis.fetch = async (input, init) => {
  const res = await realFetch(base + String(input), { ...init, headers: { ...(init?.headers as object), cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; ') } });
  for (const line of res.headers.getSetCookie()) {
    const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
    if (value) cookies.set(name!, value);
    else cookies.delete(name!);
  }
  return res;
};
const until = async (done: () => unknown) => {
  for (const end = Date.now() + 5000; !(await done()); await new Promise((resolve) => setTimeout(resolve, 5))) assert.ok(Date.now() < end, 'It never came.');
};

let app: WebChatApp;
let server: http.Server;
let db: Db;
let opened = 0;

async function openTab() {
  const name = ++opened;
  const [core, members, docs, board, account, { keyring }, { store }] = await Promise.all(
    ['chat/core', 'chat/members', 'docs', 'board', 'e2ee/account', 'e2ee/keyring', 'store'].map((file) => import(`../client/src/${file}.ts?tab=${name}`)),
  );
  return {
    ...core, ...members, ...docs, ...board, account, keyring, store,
    launch: async () => assert.deepEqual(await core.startChat(noop), { status: 'ready' }),
    async hears(done: () => unknown) {
      await until(async () => (await core.syncNow(), done()));
    },
    chat: (id: number) => store.get().conversations[id],
    texts: (id: number): string[] => (store.get().messages[id] ?? []).map((m: { text: string }) => m.text),
  };
}

const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: { status: number; code?: string }) => [error.status, error.code]);
const becomeAgent = (agent: Person, owner: number) => app.sql.query('UPDATE webchat.users SET agent_owner = $2 WHERE id = $1', [agent.id, owner]);
const quick = (name: string) => Person.signUp(base, name, PASSWORD, undefined, 1000);

before(async () => {
  const config = loadConfig({ PGLITE_DIR: ':memory:', INVITE_CODE: 'friends-only', GITHUB_POLL_SECONDS: '0' });
  app = await createTestApp({ ...config, logger: { info() {}, warn() {}, error() {} } });
  server = http.createServer(app.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  db = await openDb(app.sql);
});
after(async () => {
  app.endStreams();
  server.closeAllConnections();
  server.close();
  await app.close();
});

describe('what the server says of the coding agents that people had (D-426)', () => {
  let [ann, bo, laptop]: Person[] = [];
  let [direct, group, channel, project] = [0, 0, 0, 0];

  before(async () => {
    [ann, bo, laptop] = await Promise.all([quick('anna'), quick('boris'), Person.signUp(base, 'laptop', PASSWORD)]);
    for (const person of [ann!, bo!, laptop!]) await person.sync();
    direct = (await ann!.request<ConversationDTO>('POST', '/conversations/direct', { userId: laptop!.id, key: await ann!.newChatKey([ann!.id, laptop!.id], 'direct') })).id;
    group = (await ann!.request<ConversationDTO>('POST', '/conversations/group', { title: 'Thesis', memberIds: [bo!.id, laptop!.id], key: await ann!.newChatKey([ann!.id, bo!.id, laptop!.id]) })).id;
    ({ id: project, channel: { id: channel } } = await ann!
      .request<CreateProjectResponse>('POST', '/projects', { name: 'Capstone', memberIds: [bo!.id, laptop!.id], key: await ann!.newChatKey([ann!.id, bo!.id, laptop!.id]) })
      .then((made) => ({ id: made.channel.projectId!, channel: made.channel })));
    await laptop!.sync();
    for (const chat of [direct, group, channel]) await laptop!.send(chat, { text: 'The sums are fixed.' });
    await app.sql.query('UPDATE webchat.messages SET urgent = true WHERE conversation_id = $1', [direct]);
    assert.deepEqual([await db.unreadTotal(ann!.id), (await db.urgentRings()).length], [3, 1]);
    await becomeAgent(laptop!, ann!.id);
  });

  test('a page gets no chat with one, and no list of members that names one', async () => {
    const { conversations, projects, users, urgent } = await ann!.request<BootstrapDTO>('GET', '/bootstrap');
    assert.deepEqual(conversations.map((c) => c.id).sort(), [group, channel].sort());
    for (const chat of conversations) assert.deepEqual(chat.members.map((m) => m.userId).sort(), [ann!.id, bo!.id].sort());
    assert.deepEqual(projects.map((p) => p.memberIds.sort()), [[ann!.id, bo!.id].sort()]);
    assert.deepEqual(users.filter((u) => !u.deleted).map((u) => u.username), ['boris']);
    assert.ok(users.find((u) => u.id === laptop!.id)?.keys, 'its name and keys stay for what it signed');
    assert.deepEqual(urgent, []);
  });

  test('its old words stay in a team and a group, and a chat with one is not found', async () => {
    for (const chat of [group, channel]) {
      const [message] = await bo!.request<MessageDTO[]>('GET', `/conversations/${chat}/messages`);
      assert.equal(message!.senderId, laptop!.id);
    }
    for (const [method, path, body] of [['GET', 'messages'], ['POST', 'read', { messageId: 1 }], ['PUT', 'mute', { muted: true }]] as const) {
      assert.deepEqual(await refusal(ann!.request(method, `/conversations/${direct}/${path}`, body)), [404, undefined], path);
    }
  });

  test('nothing in a hidden chat counts as unread or rings', async () => {
    assert.equal(await db.unreadTotal(ann!.id), 2);
    assert.deepEqual(await db.urgentRings(), []);
  });

  test('one that is still installed is refused on every address, and its sign-ins use up no limit', async () => {
    const gone = [403, 'agents_gone'];
    assert.deepEqual(await refusal(laptop!.sync()), gone);
    assert.deepEqual(await refusal(laptop!.request('GET', '/bootstrap')), gone);
    assert.deepEqual(await refusal(laptop!.request('GET', `/conversations/${group}/messages`)), gone);
    const { kdfSalt } = await bo!.request<ConfigDTO>('GET', '/config');
    const { authKey } = await deriveAccountSecrets(PASSWORD, 'laptop', kdfSalt);
    await app.sql.query('DELETE FROM webchat.rate_limits');
    for (let i = 0; i < 25; i++) assert.deepEqual(await refusal(laptop!.request('POST', '/auth/login', { username: 'laptop', authKey })), gone);
    assert.equal(await refusal(bo!.request('GET', '/bootstrap')), 'done');
    const counts = await app.sql.query<{ count: number }>('SELECT count FROM webchat.rate_limits WHERE count > 0');
    assert.deepEqual(counts, [], 'the owner signs in from the same address');
  });

  test('nobody pairs a new one, writes to an old one, or adds it to a chat or a team', async () => {
    const [id, keyId] = [laptop!.id, 'x'.repeat(22)];
    const wrappedKeys = [ann!.id, id].map((userId) => ({ userId, iv: 'i'.repeat(16), data: 'd'.repeat(64) }));
    assert.deepEqual(await refusal(ann!.request('POST', '/pairings', {})), [404, undefined]);
    assert.deepEqual(await refusal(ann!.request('POST', '/conversations/direct', { userId: id, key: { keyId, wrappedKeys } })), [404, undefined]);
    assert.deepEqual(await refusal(ann!.request('POST', '/conversations/group', { title: 'Ours', memberIds: [id], key: { keyId, wrappedKeys } })), [404, undefined]);
    assert.deepEqual(await refusal(ann!.request('POST', '/projects', { name: 'Ours', memberIds: [id], key: { keyId, wrappedKeys } })), [404, undefined]);
    assert.deepEqual(await refusal(ann!.request('PUT', `/conversations/${group}/owner`, { userId: id })), [409, 'stale_group']);
    assert.deepEqual(await refusal(ann!.request('PUT', `/projects/${project}/owner`, { userId: id })), [409, 'stale_project']);
  });

  test('a team that only its owner and an agent are in goes with its owner, and nobody else loses one', async () => {
    const [cy, tablet] = await Promise.all([quick('cyra'), quick('tablet')]);
    for (const person of [cy, tablet]) await person.sync();
    const { channel: own } = await cy.request<CreateProjectResponse>('POST', '/projects', { name: 'Alone', memberIds: [tablet.id], key: await cy.newChatKey([cy.id, tablet.id]) });
    await becomeAgent(tablet, cy.id);
    await cy.request('DELETE', '/auth/account');
    assert.equal(await db.getProject(own.projectId!), undefined);
    assert.ok(await db.getProject(project));
    assert.equal((await db.getUser(tablet.id))?.deleted_at === null, false, 'the agent went with its owner');
  });
});

describe('a page that knew an agent, after the update (D-426)', () => {
  test('makes the chat a new key that the agent does not get, and still opens what the agent signed', async () => {
    const [dora, tower] = await Promise.all([quick('dora'), quick('tower')]);
    const before = await openTab();
    await before.account.register({ username: 'eve', displayName: 'Eve', password: PASSWORD, inviteCode: 'friends-only' });
    await before.launch();
    await before.hears(() => before.store.get().users[tower.id] && before.store.get().users[dora.id]);
    const eve: number = before.store.get().me.id;
    const chat: number = await before.createProject('Capstone', [dora.id, tower.id]);
    const alone: number = await before.startDirectChat(tower.id);
    const team: number = before.chat(chat).projectId;
    const doc: string = await before.createDoc(team, 'Roadmap', [], { board: 'roadmap' });
    const card = before.newSectionId();
    const cards = async (tab: Awaited<ReturnType<typeof openTab>>) => {
      const { me, users } = tab.store.get();
      const { cardsOf, usernamesOf } = await import('../shared/board.ts');
      const members = tab.chat(chat).members.map((m: { userId: number }) => m.userId);
      return cardsOf(await tab.loadCards(tab.store.get().docs[doc]), members, usernamesOf(members, users, me));
    };
    await before.addCard(before.store.get().docs[doc], card, 'K', (id: string) => cardText(id, 'Fix the sums', 'Ready', 'Seen: on a phone.'));
    await tower.sync();
    await tower.send(chat, { text: 'The sums are fixed.' });
    await tower.editSection(tower.docs.find((d) => d.id === doc)!, card, (now) => ({ ...now!, text: now!.text.replace('Status: Ready.', 'Status: Running: Eve’s agent.') }));
    await before.loadChat(chat);
    await before.hears(() => before.texts(chat).length === 1);
    const oldKey = before.chat(chat).keyId;

    await becomeAgent(tower, eve);
    const page = await openTab();
    await page.launch();
    await page.hears(() => page.chat(chat) && page.chat(chat).keyId !== oldKey && !page.chat(chat).needsNewKey);
    assert.deepEqual(page.chat(chat).members.map((m: { userId: number }) => m.userId).sort(), [eve, dora.id].sort());
    assert.equal(page.chat(alone), undefined);
    const seats = await app.sql.query<{ user_id: number }>('SELECT user_id FROM webchat.conversation_keys WHERE conversation_id = $1 ORDER BY user_id', [chat]);
    assert.deepEqual(seats.map((s) => s.user_id), [eve, dora.id].sort((a, b) => a - b));

    await page.loadChat(chat);
    assert.deepEqual(page.texts(chat), ['The sums are fixed.']);
    await page.sendMessage(chat, 'We go on by hand.', false);
    await page.hears(() => Object.keys(page.store.get().pending).length === 0);
    assert.equal((await dora.sync()).length, 2);
    await dora.send(chat, { text: 'Yes.' });
    await page.hears(() => page.texts(chat).length === 3);
    assert.deepEqual(page.texts(chat), ['The sums are fixed.', 'We go on by hand.', 'Yes.']);

    const [held] = await cards(page);
    assert.deepEqual([held!.status, held!.owner, held!.failed], ['Running: Eve’s agent', eve, false]);
    await page.rewriteCard(page.store.get().docs[doc], card, (now: typeof held) => page.moved(now, { to: 'review' }, page.store.get().me));
    assert.equal((await cards(page))[0]!.status, 'In review');
  });
});
