import { FakeElement } from './fakeBrowser.ts';
import { rows } from './fakeDisk.ts';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { BroadcastChannel } from 'node:worker_threads';
import * as React from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { chatKeyId, createIdentity, decryptContent, encryptMessage, importChatKey, importIdentity, newChatKeyBytes, newPairingCode, openChatKeyBytes, pairingProof, sealReplaces, wrapChatKey, type Identity, type MessageContent } from '../shared/e2ee.ts';
import { AGENT_LEVEL, type ConversationDTO, type MessageDTO, type PairingDTO, type ProjectDTO, type UserDTO } from '../shared/types.ts';

const noop = () => undefined;
Object.assign((globalThis as unknown as { document: object }).document, { getElementById: () => null });
Object.assign(navigator, { sendBeacon: () => true });
Object.assign(globalThis, { React, CSS: { supports: () => false }, ResizeObserver: class { observe() {} disconnect() {} }, matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }), location: { search: '', pathname: '/', origin: 'http://localhost', reload: noop }, history: { replaceState: noop }, BroadcastChannel, requestAnimationFrame: (work: () => void) => setTimeout(work) });

registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context);
    const { search } = new URL(context.parentURL ?? 'file:///');
    return search.startsWith('?tab=') && found.url.includes('/client/src/') && !found.url.endsWith('.css') ? { ...found, url: found.url + search } : found;
  },
});

const [ME, BO, LAPTOP, OTHER, BOS] = [1, 2, 3, 4, 5];
const secrets = await createIdentity();
const [me, ...others] = (await Promise.all([secrets, ...(await Promise.all([BO, LAPTOP, OTHER, BOS].map(createIdentity)))].map(importIdentity))) as [Identity, ...Identity[]];
const identities: Record<number, Identity> = Object.fromEntries([me, ...others].map((identity, i) => [i + 1, identity]));
const EVERY_LEVEL = Object.values(AGENT_LEVEL).reduce((sum, level) => sum + level, 0);

const person = (id: number, displayName: string, agentOwner: number | null = null): UserDTO => ({ id, username: `user${id}`, displayName, keys: identities[id]!.publicKeys, agentOwner, deleted: false, online: true, lastSeen: 1, protocol: agentOwner ? EVERY_LEVEL : 0, agentRepos: [] });
const people = [person(ME, 'Ann'), person(BO, 'Bo')];
const mine = person(LAPTOP, 'Laptop', ME);
const listed = person(OTHER, 'Desktop', ME);

interface Chat {
  dto: ConversationDTO;
  raw: Uint8Array<ArrayBuffer>;
  messages: MessageDTO[];
}
let users: UserDTO[] = [];
let projects: ProjectDTO[] = [];
let chats: Chat[] = [];
let pairing: PairingDTO | undefined;
let approved: UserDTO;
let nextId = 0;
let sent: Array<{ to: number; content: MessageContent }> = [];
let keysMade: string[] = [];
let delivered: number[] = [];
const heard = new Map<string, string>();

const withOther = ({ dto }: Chat) => dto.members.find((m) => m.userId !== ME)!.userId;
const chatWith = (id: number) => chats.find((c) => withOther(c) === id)!;
const list = () => ({ users, projects, docs: [], conversations: chats.map(({ dto, messages }) => ({ ...dto, lastMessage: messages.at(-1) ?? null })), cursor: nextId });
const stampNow = () => JSON.stringify([users, projects, chats.map(({ dto, messages }) => [dto.id, dto.keyId, messages.length])]);

const addChat = (id: number, otherId: number, keyId: string, raw: Uint8Array<ArrayBuffer>, myKey: ConversationDTO['myKey']) => {
  const dto = { id, type: 'direct', title: null, projectId: null, members: [ME, otherId].map((userId) => ({ userId, lastDeliveredId: 0, lastReadId: 0 })), lastMessage: null, unread: 0, updatedAt: 0, keyId, myKey, keyLinks: [], muted: false, needsNewKey: false } as unknown as ConversationDTO;
  chats.push({ dto, raw, messages: [] });
  return dto;
};
async function openChat(id: number) {
  const raw = newChatKeyBytes();
  const keyId = await chatKeyId(raw, 'direct', [ME, id]);
  const chatId = 100 + id;
  addChat(chatId, id, keyId, raw, { wrappedBy: id, ...(await wrapChatKey(raw, { id, identity: identities[id]! }, { id: ME, dh: me.publicKeys.dh }, keyId, chatId)) });
}
async function writes(id: number, content: Partial<MessageContent> & { text: string }, createdAt = Date.now()) {
  const { dto, raw, messages } = chatWith(id);
  const meta = { conversationId: dto.id, senderId: id, urgent: false, clientId: `c${++nextId}` };
  messages.push({ ...meta, id: nextId, kind: 'message', body: '', createdAt, envelope: await encryptMessage(await importChatKey(raw), dto.keyId!, identities[id]!.signPrivate, meta, content) });
}

globalThis.fetch = async (input, init) => {
  const { pathname, searchParams } = new URL(String(input), 'http://localhost');
  const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
  if (pathname === '/api/bootstrap') return startAnswers.shift() ?? Response.json({ me: people[0], stamp: stampNow(), urgent: [], ...list() });
  if (pathname === '/api/sync') {
    const stamp = stampNow();
    if (body.stamp === stamp) heard.set(body.tabId, stamp);
    return Response.json(body.stamp === stamp ? { changed: false, stamp, cursor: nextId } : { ...list(), changed: true, stamp, messages: chats.flatMap((c) => c.messages).filter((m) => m.id > body.cursor), more: false });
  }
  if (pathname.startsWith('/api/pairings/')) {
    if (init?.method === 'GET') return Response.json(pairing);
    users = [...users, approved];
    onApproved();
    await approval;
    return Response.json(approved);
  }
  if (pathname.startsWith('/api/agents/')) {
    users = afterRemoval ?? users.map((u) => (u.id === Number(pathname.split('/').at(-1)) ? { ...u, agentOwner: null, deleted: true } : u));
    return new Response(null, { status: 204 });
  }
  if (pathname === '/api/conversations/ids') return Response.json({ id: ++nextId + 1000 });
  if (pathname === '/api/conversations/direct') {
    const { keyId, conversationId, wrappedKeys } = body.key;
    keysMade.push(`first for ${body.userId}`);
    const [own, theirs] = [ME, body.userId].map((id) => wrappedKeys.find((k: { userId: number }) => k.userId === id));
    const { raw } = await openChatKeyBytes(theirs, { id: body.userId, identity: identities[body.userId]! }, { id: ME, dh: me.publicKeys.dh }, keyId, conversationId);
    return Response.json(addChat(conversationId, body.userId, keyId, raw, { wrappedBy: ME, iv: own.iv, data: own.data }));
  }
  const [, id, what] = /^\/api\/conversations\/(\d+)\/(\w+)/.exec(pathname) ?? [];
  const chat = chats.find((c) => c.dto.id === Number(id));
  if (what === 'key') keysMade.push(`next for ${withOther(chat!)}`);
  if (chat && what === 'messages') {
    if (init?.method === 'GET') {
      await historyWaits();
      return Response.json(chat.messages.filter((m) => m.id < Number(searchParams.get('before') ?? Infinity)).slice(searchParams.has('long') ? -200 : -50));
    }
    const { envelope, urgent, clientId, kind } = body;
    const meta = { conversationId: chat.dto.id, senderId: ME, urgent, clientId };
    sent.push({ to: withOther(chat), content: await decryptContent(await importChatKey(chat.raw), me.publicKeys.sign, meta, envelope) });
    const message: MessageDTO = { ...meta, id: ++nextId, kind, body: '', createdAt: Date.now(), envelope };
    chat.messages.push(message);
    return Response.json(message);
  }
  if (pathname === '/api/github') return Response.json({ account: null, events: [] });
  return init?.method === 'GET' ? Response.json({}) : new Response(null, { status: 204 });
};
let approval = Promise.resolve();
let onApproved = noop as () => void;
let startAnswers: Response[] = [];
let afterRemoval: UserDTO[] | undefined;
let historyWaits: () => unknown = noop;

const until = async (done: () => unknown) => {
  while (!done()) await new Promise((resolve) => setImmediate(resolve));
};
let tabs: Array<{ sessionExpired: () => Promise<unknown> }> = [];

async function openTab(waits = true) {
  const [core, agent, { store, actions, useAppState }, { keyring }, agents, { AgentsView }, { ChatView }] = await Promise.all(
    ['chat/core.ts', 'chat/agent.ts', 'store.ts', 'e2ee/keyring.ts', 'agents.ts', 'components/AgentsView.tsx', 'components/ChatView.tsx'].map((file) => import(`../client/src/${file}?tab=${tabs.length}-${turn}`)),
  );
  if (!(await keyring.load(ME))) await keyring.adopt(ME, secrets);
  assert.deepEqual(await core.startChat(noop), { status: 'ready' });
  const state = () => store.get();
  const loaded = () => agents.agentChats(state()).every((c: ConversationDTO) => state().historyComplete[c.id]);
  const hears = async () => {
    const now = stampNow();
    await until(() => (void core.syncNow(), JSON.stringify(Object.keys(state().users).map(Number)) === JSON.stringify(users.map((u) => u.id)) && [...heard.values()].includes(now)));
    heard.clear();
  };
  let drawn: number[] = [];
  function Drawn() {
    const { users } = useAppState((s: unknown) => s);
    React.useEffect(() => void (drawn = agents.ownAgents(users, ME).map((u: UserDTO) => u.id)));
    return null;
  }
  const tab = {
    ...core,
    ...agent,
    actions,
    state,
    hears,
    own: (): number[] => agents.ownAgents(state().users, ME).map((u: UserDTO) => u.id),
    asked: (): number[] => Object.values(state().users as Record<number, UserDTO & { unconfirmed?: true }>).filter((u) => u.unconfirmed).map((u) => u.id),
    agentChats: (): number[] => agents.agentChats(state()).map((c: ConversationDTO) => c.members.find((m) => m.userId !== ME)!.userId),
    proposals: () => agents.proposalsWaiting(agents.agentChats(state()).flatMap((c: ConversationDTO) => agents.threadsOf(state().messages[c.id] ?? [], ME, c.members[1]!.userId))),
    texts: (id: number): string[] => (state().messages[chatWith(id).dto.id] ?? []).map((m: { text: string }) => m.text),
    shows: (id?: number): string => renderToStaticMarkup(id === undefined ? React.createElement(AgentsView) : React.createElement(ChatView, { conversation: state().conversations[chatWith(id).dto.id], onAddPeople: noop, onMembers: noop })),
    mount: () => createRoot(new FakeElement('div') as unknown as Element).render(React.createElement(React.Fragment, null, React.createElement(AgentsView), React.createElement(Drawn))),
    drawn: (id: number) => until(() => drawn.includes(id)),
  };
  tabs.push(tab);
  if (!waits) return tab;
  await hears();
  await until(loaded);
  return tab;
}
let turn = 0;

async function pair(tab: Awaited<ReturnType<typeof openTab>>, agent: UserDTO, replaces?: number) {
  const code = newPairingCode();
  approved = agent;
  pairing = { keys: agent.keys!, proof: await pairingProof(code, agent.keys!), approved: null, ...(replaces && { replaces: await sealReplaces(code, agent.keys!, replaces) }) };
  const found = await tab.pairingKeys(code);
  await tab.connectAgent(code, found.keys, agent.displayName, []);
  return found.replaces as UserDTO | undefined;
}
function setDisk(kept: Map<string, unknown>) {
  rows.clear();
  for (const [key, value] of kept) rows.set(key, value);
}
async function closeTabs() {
  const kept = new Map(rows);
  for (const tab of tabs) await tab.sessionExpired();
  setDisk(kept);
  tabs = [];
  turn++;
}

beforeEach(() => {
  rows.clear();
  heard.clear();
  [users, projects, chats, sent, keysMade, delivered, approval, onApproved, historyWaits, startAnswers, afterRemoval] = [[...people, mine], [], [], [], [], [], Promise.resolve(), noop, noop, [], undefined];
  Object.assign(globalThis, { webchatDesktop: { deliver: async (message: MessageDTO) => void delivered.push(message.conversationId) } });
});
afterEach(closeTabs);

const ASKS = 'you did not connect it in this browser';

describe("Which accounts a browser takes as the user's own agents (K-367)", () => {
  test('the agents of the first list are taken as they are, with nothing to confirm, also in a later start and after a new sign-in', async () => {
    users.push(listed);
    let tab = await openTab();
    assert.deepEqual([tab.own(), tab.asked()], [[LAPTOP, OTHER], []]);
    await closeTabs();
    tab = await openTab();
    assert.deepEqual([tab.own(), tab.asked()], [[LAPTOP, OTHER], []]);
    for (const end of [tab.signOut, tab.sessionExpired]) {
      await end();
      assert.equal(rows.has('identity'), false);
      tab = await openTab();
      assert.deepEqual([tab.own(), tab.asked()], [[LAPTOP, OTHER], []]);
    }
    users = [...users, person(BOS, 'Tablet', ME)];
    await tab.hears();
    assert.deepEqual([tab.own(), tab.asked()], [[LAPTOP, OTHER], [BOS]]);
  });

  test('for an account that this browser did not connect, the page makes no chat and no key, asks nothing, tells it nothing and hands nothing to the desktop app', async () => {
    await openChat(LAPTOP);
    const tab = await openTab();
    users = [...people, { ...mine, online: false }, listed];
    await tab.hears();
    tab.actions.startSession();
    tab.mount();
    users = [...people, mine, listed];
    await tab.hears();
    await until(() => sent.some(({ content }) => content.setup));
    await tab.verifyKeys(tab.state().users[BO]);
    assert.deepEqual([sent.map(({ to }) => to), keysMade], [[LAPTOP, LAPTOP], []]);

    await openChat(OTHER);
    await writes(OTHER, { text: 'Link Codex?', ask: { kind: 'link', step: 'request', harness: 'Codex' } });
    await writes(OTHER, { text: 'A card', board: { kind: 'proposal', project: 9, repo: 'team/app', card: { kind: 'K', title: 'Tidy up', body: 'Now.' } } });
    await tab.hears();
    await tab.loadChat(chatWith(OTHER).dto.id);
    await tab.verifyKeys(tab.state().users[BO]);
    const fromAgents = () => [tab.agentChats(), tab.proposals(), tab.shows().includes('Approve linking Codex')];
    assert.deepEqual(fromAgents(), [[LAPTOP], 0, false]);
    delivered = [];
    await tab.sendMessage(chatWith(OTHER).dto.id, 'Who is this?', false);
    assert.deepEqual([delivered, keysMade], [[], []]);
    await tab.sendMessage(chatWith(LAPTOP).dto.id, 'Hello', false);
    assert.deepEqual(delivered, [chatWith(LAPTOP).dto.id]);

    await tab.confirmAgent(OTHER);
    assert.deepEqual(fromAgents(), [[LAPTOP, OTHER], 1, true]);
  });

  test('the coding agents pane and the chat ask about such an account, and only until the user confirms it', async () => {
    const tab = await openTab();
    assert.doesNotMatch(tab.shows(), new RegExp(ASKS));
    users = [...users, listed];
    await openChat(OTHER);
    await openChat(BO);
    await tab.hears();
    for (const view of [tab.shows(), tab.shows(OTHER)]) assert.match(view, new RegExp(`Desktop is yours, but ${ASKS}.*It is my agent`));
    assert.doesNotMatch(tab.shows(BO), new RegExp(ASKS));
    await tab.confirmAgent(OTHER);
    assert.deepEqual([tab.own(), tab.asked()], [[LAPTOP, OTHER], []]);
    assert.doesNotMatch(tab.shows(), new RegExp(ASKS));
  });

  test('a teammate whom the server lists as the user’s agent stays a person, whose chat keeps its key, its messages and its place', async () => {
    await openChat(BO);
    for (let i = 1; i <= 120; i++) await writes(BO, { text: `Bo ${i}` });
    const tab = await openTab();
    await tab.loadChat(chatWith(BO).dto.id);
    const { [BO]: before } = tab.state().users;
    const { unread: _, ...chat } = tab.state().conversations[chatWith(BO).dto.id];
    users = users.map((u) => (u.id === BO ? { ...u, agentOwner: ME } : u));
    await tab.hears();
    const { unconfirmed, ...now } = tab.state().users[BO];
    const { unread: __, ...chatNow } = tab.state().conversations[chatWith(BO).dto.id];
    assert.deepEqual([now, unconfirmed, tab.agentChats(), chatNow], [before, true, [], chat]);
    await tab.sendMessage(chatWith(BO).dto.id, 'Lunch?', false);
    assert.deepEqual([sent.map(({ to, content }) => [to, content.text]), keysMade, delivered], [[[BO, 'Lunch?']], [], []]);

    users = [...people, mine];
    await closeTabs();
    const later = await openTab();
    await later.loadChat(chatWith(BO).dto.id);
    await later.loadOlder(chatWith(BO).dto.id);
    await later.loadOlder(chatWith(BO).dto.id);
    assert.deepEqual([later.asked(), later.texts(BO)], [[], [...Array.from({ length: 120 }, (_, i) => `Bo ${i + 1}`), 'Lunch?']]);
  });

  test('an agent paired in one tab ends with nothing to confirm in the other, which heard of it first', async () => {
    const first = await openTab();
    const second = await openTab();
    let answer!: () => void;
    approval = new Promise((resolve) => (answer = resolve));
    onApproved = () => void second.hears().then(() => {
      assert.deepEqual([second.own(), second.asked()], [[LAPTOP], [OTHER]]);
      answer();
    });
    await pair(first, listed);
    await until(() => second.asked().length === 0);
    assert.deepEqual([first.own(), first.asked(), second.own()], [[LAPTOP, OTHER], [], [LAPTOP, OTHER]]);
  });

  test('another browser of the user asks once, in all its tabs, about an agent paired elsewhere, and a new one takes it from its first list', async () => {
    await openTab();
    await closeTabs();
    const older = new Map(rows);
    const paired = await openTab();
    await pair(paired, listed);
    assert.deepEqual([paired.own(), paired.asked()], [[LAPTOP, OTHER], []]);
    await closeTabs();

    rows.clear();
    const fresh = await openTab();
    assert.deepEqual([fresh.own(), fresh.asked()], [[LAPTOP, OTHER], []]);
    await closeTabs();

    setDisk(older);
    let tab = await openTab();
    const second = await openTab();
    assert.deepEqual([tab.own(), tab.asked(), second.asked()], [[LAPTOP], [OTHER], [OTHER]]);
    await tab.confirmAgent(OTHER);
    await until(() => second.asked().length === 0);
    for (const end of [closeTabs, () => tab.signOut().then(closeTabs)]) {
      await end();
      tab = await openTab();
      assert.deepEqual([tab.own(), tab.asked()], [[LAPTOP, OTHER], []]);
    }
  });

  for (const [when, starts, opensFirst, closesAtOnce] of [['before its chat was ever opened', 0, false, false], ['days later', 2, true, false], ['just before the page closed', 0, true, true]] as const) {
    test(`an agent confirmed ${when} has its whole history, each message once, and is not asked for its settings again`, async () => {
      users = people;
      const first = await openTab();
      users = [...people, listed];
      await openChat(OTHER);
      const DAY = 24 * 60 * 60_000;
      for (let i = 1; i <= 320; i++) await writes(OTHER, { text: `Step ${i}` }, Date.now() - 3 * DAY + i);
      await writes(OTHER, { text: 'Settings', setupState: { to: 's1', claudeMd: false, skills: [], choice: { claudeMd: false, skills: [], noAttribution: false }, harnesses: [] } }, Date.now() - DAY);
      const all = [...Array.from({ length: 320 }, (_, i) => `Step ${i + 1}`), 'Settings'];
      let tab = first;
      await tab.hears();
      if (opensFirst) await tab.loadChat(chatWith(OTHER).dto.id);
      for (let i = 0; i < starts; i++) {
        await closeTabs();
        tab = await openTab();
        await tab.loadChat(chatWith(OTHER).dto.id);
        assert.deepEqual(tab.asked(), [OTHER]);
      }
      tab.actions.startSession();
      tab.mount();
      if (!closesAtOnce) historyWaits = () => tab.own().includes(OTHER) && tab.drawn(OTHER);
      await tab.confirmAgent(OTHER);
      if (closesAtOnce) {
        await closeTabs();
        tab = await openTab();
      }
      await until(() => tab.state().historyComplete[chatWith(OTHER).dto.id]);
      assert.deepEqual(tab.texts(OTHER), all);
      await tab.verifyKeys(tab.state().users[BO]);
      all.push('I checked Bo’s security code.');
      historyWaits = noop;
      await closeTabs();
      const next = await openTab();
      assert.deepEqual([next.asked(), next.texts(OTHER), sent.map(({ content }) => content.text)], [[], all, all.slice(-1)]);
    });
  }

  test('pairing a machine again replaces its agent, and once an agent is removed the browser takes it back only when the user confirms it', async () => {
    const tab = await openTab();
    const replaced = await pair(tab, { ...listed, lastSeen: 1 }, LAPTOP);
    assert.equal(replaced?.id, LAPTOP);
    await tab.replaceAgent(replaced, OTHER);
    await tab.hears();
    assert.deepEqual([tab.own(), tab.asked()], [[OTHER], []]);
    users = users.map((u) => (u.id === LAPTOP ? mine : u));
    await tab.hears();
    assert.deepEqual([tab.own(), tab.asked()], [[OTHER], [LAPTOP]]);
  });

  const removed = { ...mine, deleted: true };
  for (const [shown, next] of [['leaves it out', people], ['still names its owner', [...people, removed]], ['has it as before', [...people, mine]]] as const) {
    test(`an agent the user removed comes back only when they confirm it, also when the next list ${shown}`, async () => {
      const tab = await openTab();
      afterRemoval = [...next];
      await tab.removeAgent(mine);
      await until(() => tab.own().length === 0);
      users = [...people, mine];
      await tab.hears();
      assert.deepEqual([tab.own(), tab.asked()], [[], [LAPTOP]]);
      await closeTabs();
      assert.deepEqual((await openTab()).asked(), [LAPTOP]);
    });
  }

  test('an agent removed in another browser belongs to nobody, and comes back only when the user confirms it', async () => {
    const tab = await openTab();
    users = [...people, removed];
    await tab.hears();
    assert.deepEqual([tab.own(), tab.state().users[LAPTOP].agentOwner], [[], null]);
    users = [...people, mine];
    await tab.hears();
    assert.deepEqual([tab.own(), tab.asked()], [[], [LAPTOP]]);
  });

  for (const [whose, id] of [['a person’s', BO], ['another agent’s', LAPTOP], ['the user’s own', ME]] as const) {
    test(`a pairing that the server answers with ${whose} account ends in an error and changes no record`, async () => {
      users = [people[1]!, mine];
      const tab = await openTab();
      const kept = () => structuredClone([rows.get('pins'), rows.get('taken:agents')]);
      const before = kept();
      onApproved = () => (users = [people[1]!, mine]);
      await assert.rejects(pair(tab, { ...listed, id }), /already knows/);
      assert.deepEqual([kept(), tab.own(), tab.asked()], [before, [LAPTOP], []]);
    });
  }

  test('a start that asks again after a failed request still takes only an answer for the account of this browser', async () => {
    await openTab();
    await closeTabs();
    const answer = { ...list(), stamp: '', urgent: [], me: person(OTHER, 'Ann'), users: [person(OTHER, 'Ann'), person(BOS, 'Laptop', OTHER)] };
    startAnswers = [new Response(null, { status: 500 }), Response.json(answer)];
    const tab = await openTab(false);
    await until(() => (void tab.syncNow(), tab.state().me?.id !== ME));
    assert.deepEqual([tab.state().me, tab.agentChats(), startAnswers], [null, [], []]);
  });

  test('a teammate’s agent in a team stays the teammate’s, with nothing to confirm', async () => {
    const tab = await openTab();
    users = [...users, person(BOS, 'Bo’s agent', BO)];
    projects = [{ id: 9, name: 'Team', memberIds: [ME, BO, LAPTOP, BOS], ownerId: BO } as unknown as ProjectDTO];
    await tab.hears();
    assert.deepEqual([tab.own(), tab.asked(), tab.state().users[BOS].agentOwner], [[LAPTOP], [], BO]);
  });
});

describe('The form of a new agent chat (R-28)', () => {
  test('offers a copy of its own only for an agent whose level says that it works apart', async () => {
    const form = async (protocol: number) => {
      users = [...people, { ...mine, protocol, agentRepos: [{ repo: 'team/app', online: true, lastSeen: 1, protocol }] }];
      const tab = await openTab();
      tab.actions.startSession({ repo: 'team/app', agent: LAPTOP });
      const shown = tab.shows();
      await closeTabs();
      return shown;
    };
    assert.match(await form(EVERY_LEVEL), /Where the agent works.*Your folder.*Its own copy/s);
    const older = await form(EVERY_LEVEL - AGENT_LEVEL.worktrees);
    assert.match(older, /Ask in app/);
    assert.doesNotMatch(older, /Where the agent works/);
  });
});
