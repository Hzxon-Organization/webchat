import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, describe, test } from 'node:test';
import { createIdentity, decryptContent, encryptFile, encryptMessage, importChatKey, importIdentity, newChatKeyBytes, newKeyId, newPairingCode, pairingProof, sealReplaces } from '../shared/e2ee.ts';
import { LIMITS, type EnvelopeDTO } from '../shared/types.ts';

const noop = () => undefined;
const events = { addEventListener: noop, removeEventListener: noop };
const realSetInterval = globalThis.setInterval;
const rows = new Map<string, unknown>();
const local: Record<string, string> = {};
Object.assign(globalThis, {
  window: { ...events, matchMedia: () => ({ matches: false }) },
  document: { ...events, visibilityState: 'visible', hasFocus: () => true, getElementById: () => null },
  setInterval: (...args: Parameters<typeof setInterval>) => realSetInterval(...args).unref(),
  indexedDB: {
    open() {
      const transaction = () => {
        const tx = { oncomplete: noop, objectStore: () => store };
        const answer = (result: unknown) => (queueMicrotask(() => tx.oncomplete()), { result });
        const store = { get: (key: string) => answer(rows.get(key)), put: (value: unknown, key: string) => answer(rows.set(key, value)), delete: (key: unknown) => answer(typeof key === 'string' ? rows.delete(key) : rows.clear()) };
        return tx;
      };
      const request = { result: { transaction }, onsuccess: noop };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  },
  IDBKeyRange: { upperBound: noop, lowerBound: noop, bound: noop },
  localStorage: { getItem: (key: string) => local[key] ?? null, setItem: (key: string, value: string) => void (local[key] = value), removeItem: (key: string) => void delete local[key] },
});
delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
registerHooks({
  load(url, context, next) {
    const loaded = next(url, context);
    return url.endsWith('/client/src/push.ts') ? { ...loaded, source: `import.meta.env = {};${loaded.source}` } : loaded;
  },
});

const [clientPush, clientCore, clientApi, clientKeyring, clientFiles, clientStore, clientAgent, clientMembers] = ['../client/src/push.ts', '../client/src/chat/core.ts', '../client/src/api.ts', '../client/src/e2ee/keyring.ts', '../client/src/files.ts', '../client/src/store.ts', '../client/src/chat/agent.ts', '../client/src/chat/members.ts'];
const { handedOver, handOver, loadBack, loadChat, loadOlder, loadSteps, markRead, onIncoming, openDocs, retryMessage, seen, sendContent, sendFile, sessionExpired, shouldAlert, signOut, startChat } = await import(clientCore);
const { disablePushHere, enableNotifications, syncPushSubscription, turnOffPushHere } = await import(clientPush);
const { api } = await import(clientApi);
const { keyring } = await import(clientKeyring);
const { openFile, prepareFile, RefusedFileError } = await import(clientFiles);
const { actions, store } = await import(clientStore);
const { answerPermit, pairingKeys, replaceAgent } = await import(clientAgent);
const { removeGroupMember, removeProjectMember } = await import(clientMembers);

const person = (id: number, agentOwner: number | null = null) => ({ id, displayName: `Person ${id}`, keys: null, agentOwner, deleted: false });
const chatWith = (id: number, memberIds: number[], fields = {}) => ({
  id,
  type: 'direct',
  members: memberIds.map((userId) => ({ userId, lastReadId: 0, lastDeliveredId: 0 })),
  lastMessage: null,
  unread: 0,
  keyLinks: [],
  muted: false,
  ...fields,
});

describe('Alerts in client/src/chat/core.ts', () => {
  test('a page the desktop app gives up leaves the next one its place among the messages, for the same account only (D-234)', () => {
    const left = handOver(1, 40, [38, 40, 41, 43]);
    assert.deepEqual(handedOver(left, 1), { userId: 1, cursor: 40, seen: [41, 43] });
    assert.equal(handedOver(left, 2), undefined, 'another account signed in since');
    assert.equal(handedOver(undefined, 1), undefined, 'a page that only loads');
  });

  test('history handles no message: one that came since the page before this one alerts at the check-in that brings it (D-234)', async () => {
    const [ME, BO, CHAT] = [1, 3, 34];
    const since = { id: 912, conversationId: CHAT, senderId: BO, kind: 'message', urgent: false, createdAt: 1, clientId: 'c912', body: 'While no page lived', envelope: null };
    actions.reset();
    actions.bootstrap({ me: person(ME), users: [person(ME), person(BO)], projects: [], conversations: [chatWith(CHAT, [ME, BO])], docs: [], docsSeen: {} });
    globalThis.fetch = async () => Response.json([since]);
    await loadOlder(CHAT);
    assert.deepEqual(store.get().messages[CHAT].map((m: { id: number }) => m.id), [912]);
    assert.equal(seen.has(912), false);
  });

  test('a message that a check-in brings while the first page loads is in the chat (D-259)', async () => {
    const [ME, BO, CHAT] = [1, 3, 35];
    const row = (id: number) => ({ id, conversationId: CHAT, senderId: BO, kind: 'message', urgent: false, createdAt: id, clientId: `c${id}`, body: `Text ${id}`, envelope: null });
    actions.reset();
    actions.bootstrap({ me: person(ME), users: [person(ME), person(BO)], projects: [], conversations: [chatWith(CHAT, [ME, BO], { lastMessage: row(1) })], docs: [], docsSeen: {} });
    let asks = 0;
    globalThis.fetch = async () => {
      if (++asks > 1) return Response.json([row(1), row(2)]);
      actions.upsertConversation(chatWith(CHAT, [ME, BO], { lastMessage: row(2) }));
      return Response.json([row(1)]);
    };
    await loadOlder(CHAT);
    assert.deepEqual(store.get().messages[CHAT].map((m: { id: number }) => m.id), [1, 2]);
  });

  test('a click on a chat whose first page is already loading asks for that page once (D-259)', async () => {
    const [ME, BO, CHAT] = [1, 3, 36];
    const row = { id: 1, conversationId: CHAT, senderId: BO, kind: 'message', urgent: false, createdAt: 1, clientId: 'c1', body: 'Text', envelope: null };
    actions.reset();
    actions.bootstrap({ me: person(ME), users: [person(ME), person(BO)], projects: [], conversations: [chatWith(CHAT, [ME, BO], { lastMessage: row })], docs: [], docsSeen: {} });
    let asks = 0;
    globalThis.fetch = async (url) => (String(url).includes('/messages') && asks++, Response.json([row]));
    await Promise.all([loadChat(CHAT), loadChat(CHAT)]);
    assert.equal(asks, 1);
    assert.equal(store.get().messages[CHAT].length, 1);
  });

  test('a message whose signature does not check out never alerts, so the server cannot ring the urgent alarm, but in view it is read (D-016, D-078)', () => {
    const [ME, BO, CHAT] = [1, 3, 21];
    const forged = { id: 5, conversationId: CHAT, senderId: BO, kind: 'message', urgent: true, createdAt: 1, clientId: 'c5', text: '', security: 'failed' };
    actions.reset();
    actions.bootstrap({ me: person(ME), users: [person(ME), person(BO)], projects: [], conversations: [chatWith(CHAT, [ME, BO], { lastMessage: forged, unread: 1 })], docs: [], docsSeen: {} });
    const read: string[] = [];
    globalThis.fetch = async (url, init) => (read.push(`${init?.method} ${url} ${init?.body}`), new Response(null, { status: 204 }));
    const arrives = (message: typeof forged) => shouldAlert(message, store.get().conversations[CHAT]) && onIncoming(message);

    arrives(forged);
    arrives({ ...forged, urgent: false });
    assert.deepEqual(store.get().urgent, []);
    assert.deepEqual(store.get().toasts, []);

    actions.setActive(CHAT);
    actions.setHistory(CHAT, [forged], true);
    arrives(forged);
    assert.deepEqual(read, [`POST /api/conversations/${CHAT}/read {"messageId":5}`]);
    assert.equal(store.get().conversations[CHAT].unread, 0);
  });

  test("an agent's notes for the pane, such as a run's progress, never alert, and still mark the chat in view read (D-136)", async () => {
    const [ME, AGENT, CHAT] = [1, 2, 20];
    const answer = { id: 6, conversationId: CHAT, senderId: AGENT, kind: 'message', urgent: false, createdAt: 1, clientId: 'c6', text: 'The tests pass.', security: 'encrypted' };
    const notes = [
      { run: { kind: 'progress', request: 3, note: 'Reading the tests' } },
      { permit: { kind: 'settled', to: 'q1', outcome: 'allowed' } },
      { setupState: { to: 's1', claudeMd: false, skills: [], choice: {} } },
      { sessionList: { to: 's2', repo: 'team/app', harness: 'claude', sessions: [] } },
    ].map((note, i) => ({ ...answer, id: 7 + i, text: 'A note', ...note }));
    actions.reset();
    actions.bootstrap({ me: person(ME), users: [person(ME), person(AGENT, ME)], projects: [], conversations: [chatWith(CHAT, [ME, AGENT])], docs: [], docsSeen: {} });

    for (const note of notes) onIncoming(note);
    assert.deepEqual(store.get().toasts, []);
    onIncoming(answer);
    assert.deepEqual(store.get().toasts.map((t: { body: string }) => t.body), ['The tests pass.']);

    const read: string[] = [];
    globalThis.fetch = async (url, init) => (read.push(`${init?.method} ${url} ${init?.body}`), new Response(null, { status: 204 }));
    const progress = notes[0]!;
    actions.upsertConversation(chatWith(CHAT, [ME, AGENT], { lastMessage: progress, unread: 1 }));
    actions.setHistory(CHAT, [answer, progress], true);
    actions.setAgentsOpen(true);
    onIncoming(progress);
    assert.deepEqual(read, [`POST /api/conversations/${CHAT}/read {"messageId":7}`]);
    assert.equal(store.get().conversations[CHAT].unread, 0);
  });
});

describe('Doc revisions on the page, in client/src/api.ts and client/src/chat/core.ts', () => {
  test("a revision opens only in the doc and section the page asked for, not the ones the server's row names (D-081)", async () => {
    const [ME, CHAT] = [1, 10];
    const secrets = await createIdentity();
    const keysOf = () => secrets.publicKeys;
    await keyring.adopt(ME, secrets);
    const keyId = newKeyId();
    const key = await importChatKey(newChatKeyBytes());
    await keyring.remember(CHAT, keyId, key);
    await keyring.chatOfDoc('X', CHAT);
    const general = { id: CHAT, keyId, myKey: { wrappedBy: ME }, members: [], keyLinks: [] };
    let id = 0;
    const revision = async (docId: string, section: string, text: string) => ({
      id: ++id,
      docId,
      section,
      authorId: ME,
      envelope: await keyring.sealDoc(key, keyId, { conversationId: CHAT, docId, section }, { text }),
      createdAt: 1,
      updatedAt: 1,
    });
    const answers = new Map<string, unknown>();
    globalThis.fetch = async (url) => new Response(JSON.stringify(answers.get(String(url))));
    const opened = async (rows: Promise<{ docId: string }[]>) => (await keyring.openDoc((await rows)[0], general, keysOf))?.text ?? null;

    const secret = await revision('X', 's1', 'Fire Bo');
    answers.set('/api/docs/X', [secret]).set('/api/docs/Y', [secret]).set('/api/docs/Y/words', [secret]);
    answers.set('/api/docs/X/sections/s1', [secret]).set('/api/docs/X/sections/s2', [secret]);
    assert.equal(await opened(api.docSections('X')), 'Fire Bo');
    assert.equal(await opened(api.sectionHistory('X', 's1')), 'Fire Bo');
    assert.equal(await opened(api.docSections('Y')), null);
    assert.equal(await opened(api.docWords('Y')), null);
    assert.equal(await opened(api.sectionHistory('X', 's2')), null);

    const title = await revision('X', 'title', 'Layoffs');
    const doc = (docId: string) => ({ id: docId, conversationId: CHAT, title });
    const [x, y] = await openDocs([doc('X'), doc('Y')], [general], keysOf);
    assert.deepEqual([x.name, y.name], ['Layoffs', 'Doc that could not be decrypted']);
  });
});

describe('Files on the page, in client/src/files.ts', () => {
  test('every message that names a file has it checked again, even when the page opened it already (D-123)', async () => {
    const plain = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new TextEncoder().encode('<script>')]);
    const sealed = await encryptFile(plain);
    const id = 'f'.repeat(22);
    globalThis.fetch = async (url) => new Response(String(url) === `/api/files/${id}` ? JSON.stringify({ url: 'https://files.test/f' }) : sealed.data);
    const photo = { id, key: sealed.key, hash: sealed.hash, name: 'a.jpg', type: 'image/jpeg', size: plain.length };
    assert.match(await openFile(photo), /^blob:/);
    await assert.rejects(openFile({ ...photo, name: 'invoice.hta', type: 'text/plain' }), RefusedFileError);
    await assert.rejects(openFile({ ...photo, key: (await encryptFile(plain)).key }), /file decryption failed/);
  });

  test('an empty file is refused as it is picked, with the reason (K-494)', async () => {
    await assert.rejects(prepareFile(new File([], 'notes.txt')), { message: 'notes.txt is empty.' });
  });

  test('a name shows its real ending, also one with a mark that turns its letters around (K-495)', async () => {
    const name = 'we\u202efdp.txt';
    assert.equal((await prepareFile(new File(['x'], name))).file.name, 'wefdp.txt');
    const file = { id: 'f'.repeat(22), key: 'k'.repeat(43), name, type: 'text/plain', size: 1 };
    const key = await importChatKey(newChatKeyBytes());
    const secrets = await createIdentity();
    const about = { conversationId: 1, senderId: 1, urgent: false, clientId: 'c1' };
    const sealed = await encryptMessage(key, newKeyId(), (await importIdentity(secrets)).signPrivate, about, { text: '', file });
    assert.equal((await decryptContent(key, secrets.publicKeys.sign, about, sealed)).file?.name, 'wefdp.txt');
  });

  test('a program renamed to .pdf that got past the sender is refused (R-005)', async () => {
    const program = new TextEncoder().encode('MZ, as a Windows program starts');
    const sealed = await encryptFile(program);
    const id = 'p'.repeat(22);
    globalThis.fetch = async (url) => new Response(String(url) === `/api/files/${id}` ? JSON.stringify({ url: 'https://files.test/p' }) : sealed.data);
    await assert.rejects(openFile({ id, key: sealed.key, hash: sealed.hash, name: 'report.pdf', type: 'application/pdf', size: program.length }), RefusedFileError);
  });
});

describe('Removing people on the page, in client/src/chat/members.ts', () => {
  test('the new key goes to everyone but the person removed and their agents (D-044)', async () => {
    const [ME, BO, CARA, BOT, CHAT, TEAM] = [1, 3, 4, 9, 50, 7];
    const secrets = await createIdentity();
    await keyring.adopt(ME, secrets);
    const withKeys = async (id: number, owner: number | null = null) => ({ ...person(id, owner), keys: (await createIdentity()).publicKeys });
    const users = [{ ...person(ME), keys: secrets.publicKeys }, await withKeys(BO), await withKeys(CARA), await withKeys(BOT, BO)];
    const memberIds = users.map((u) => u.id);
    await keyring.checkKeys(users);
    const keyed = async (type: 'group' | 'channel', projectId: number | null) => {
      const { input, key } = await keyring.createChatKey({ id: CHAT, type }, users.map((u) => ({ id: u.id, name: u.displayName, keys: u.keys })));
      await keyring.remember(CHAT, input.keyId, key);
      return { ...chatWith(CHAT, memberIds, { keyId: input.keyId, myKey: { ...input.wrappedKeys[0], wrappedBy: ME } }), type, projectId };
    };
    const chat = await keyed('group', null);
    const project = { id: TEAM, name: 'Team', ownerId: ME, createdAt: 1, memberIds };
    actions.reset();
    const show = (conversation: object) => actions.bootstrap({ me: users[0], users, projects: [project], conversations: [conversation], docs: [], docsSeen: {} });
    show(chat);
    const sealedFor: number[][] = [];
    globalThis.fetch = async (url, init) => {
      if (init?.method !== 'DELETE') return new Response('{}', { status: 500 });
      const body = JSON.parse(String(init.body));
      sealedFor.push((body.key ?? body.channelKeys[0]).wrappedKeys.map((k: { userId: number }) => k.userId));
      return Response.json(String(url).includes('/projects/') ? project : chat);
    };
    await removeGroupMember(CHAT, BO);
    show(await keyed('channel', TEAM));
    await removeProjectMember(TEAM, BO);
    assert.deepEqual(sealedFor, [[ME, CARA], [ME, CARA]]);
  });
});

describe('Sending on the page, in client/src/chat/core.ts', () => {
  const [ME, BO] = [1, 3];
  type Sent = { envelope: EnvelopeDTO; urgent: boolean; clientId: string };

  async function chatWithBo(chatId: number) {
    const secrets = await createIdentity();
    await keyring.adopt(ME, secrets);
    const me = { ...person(ME), keys: secrets.publicKeys };
    const bo = { ...person(BO), keys: (await createIdentity()).publicKeys };
    await keyring.checkKeys([me, bo]);
    const { input, key } = await keyring.createChatKey({ id: chatId, type: 'direct' }, [me, bo].map((u) => ({ id: u.id, name: u.displayName, keys: u.keys })));
    await keyring.remember(chatId, input.keyId, key);
    const chat = chatWith(chatId, [ME, BO], { keyId: input.keyId, myKey: { ...input.wrappedKeys[0], wrappedBy: ME } });
    actions.reset();
    actions.bootstrap({ me, users: [me, bo], projects: [], conversations: [chat], docs: [], docsSeen: {} });
    return (sent: Sent) => decryptContent(key, secrets.publicKeys.sign, { conversationId: chatId, senderId: ME, urgent: sent.urgent, clientId: sent.clientId }, sent.envelope);
  }

  const stored = (chatId: number, id: number, body: Sent) =>
    Response.json({ id, conversationId: chatId, senderId: ME, kind: 'message', body: '', createdAt: 1, ...body }, { status: 201 });
  const photo = { blob: new Blob([new Uint8Array([0xff, 0xd8, 0xff])]), file: { id: '', key: '', name: 'board.jpg', type: 'image/jpeg', size: 3 } };

  test('a retry sends every sealed field the message held, with fresh send times (D-051, D-061)', async () => {
    const CHAT = 30;
    const open = await chatWithBo(CHAT);
    const sent: Sent[] = [];
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Sent;
      const again = sent.some((s) => s.clientId === body.clientId);
      sent.push(body);
      return again ? stored(CHAT, sent.length, body) : Response.json({ error: 'Try again.' }, { status: 503 });
    };
    const card = { kind: 'ready', card: 'K-12', docId: 'd1', section: 's1' };
    await sendContent(CHAT, { text: 'Is K-12 ready for review?', card }, false);
    await sendContent(CHAT, { text: 'I checked their security code.', trust: { user: BO, fingerprint: 'f1', sentAt: 1 } }, false);
    for (const failed of store.get().messages[CHAT]) retryMessage(failed);
    while (sent.length < 4) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.deepEqual(sent.map((s) => s.clientId), [sent[0]!.clientId, sent[1]!.clientId, sent[0]!.clientId, sent[1]!.clientId]);
    const [note, trusted] = await Promise.all(sent.slice(2).map(open));
    assert.deepEqual(note!.card, card);
    assert.equal(trusted!.trust?.fingerprint, 'f1');
    assert.ok(trusted!.trust!.sentAt > 1);
  });

  test('a newer choice takes the place of one that was not sent, and only of that one (K-473)', async () => {
    const CHAT = 35;
    await chatWithBo(CHAT);
    let up = false;
    globalThis.fetch = async (_url, init) => (up ? stored(CHAT, 9, JSON.parse(String(init?.body)) as Sent) : Response.json({ error: 'Try again.' }, { status: 503 }));
    const link = (team: number, on: boolean) => sendContent(CHAT, { text: 'Folder', link: { workspace: 'w', team, on } }, false);
    await link(5, true);
    await link(6, true);
    await sendContent(CHAT, { text: 'Pinned', mark: { to: 'p1', pinned: true } }, false);
    await sendContent(CHAT, { text: 'Named', mark: { to: 'p1', title: 'Mine' } }, false);
    const failed = () => store.get().messages[CHAT].filter((m: { clientId: string }) => store.get().pending[m.clientId] === 'failed').map((m: { link?: { team: number }; mark?: object }) => m.link?.team ?? m.mark);
    assert.deepEqual(failed(), [5, 6, { to: 'p1', pinned: true }, { to: 'p1', title: 'Mine' }]);
    up = true;
    await link(5, false);
    await sendContent(CHAT, { text: 'Unpinned', mark: { to: 'p1', pinned: false } }, false);
    assert.deepEqual(failed(), [6, { to: 'p1', title: 'Mine' }]);
  });

  test('a jump to an old message loads the pages between, and stops at the start of the chat (K-492)', async () => {
    const CHAT = 36;
    await chatWithBo(CHAT);
    const asked: number[] = [];
    globalThis.fetch = async (url) => {
      const query = new URL(String(url), 'http://x').searchParams;
      const before = Number(query.get('before')) || 1000;
      const count = query.has('long') ? LIMITS.longPageSize : LIMITS.pageSize;
      asked.push(before);
      const ids = Array.from({ length: 900 }, (_, i) => i + 1).filter((id) => id < before).slice(-count);
      return Response.json(ids.map((id) => ({ id, conversationId: CHAT, senderId: BO, kind: 'message', body: `${id}`, createdAt: id })));
    };
    const oldest = () => store.get().messages[CHAT][0].id;
    await loadBack(CHAT, 700);
    assert.ok(oldest() <= 700 && asked.length > 1, `${oldest()}`);
    const pages = asked.length;
    await loadBack(CHAT, 800);
    assert.equal(asked.length, pages, 'nothing to load');
    await loadBack(CHAT, 0);
    assert.deepEqual([oldest(), store.get().historyComplete[CHAT]], [1, true]);
  });

  test('answers to several questions name each question that has a header, and only those (R-132)', async () => {
    const CHAT = 33;
    const open = await chatWithBo(CHAT);
    const texts: string[] = [];
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Sent;
      texts.push((await open(body))!.text);
      return stored(CHAT, texts.length, body);
    };
    const asked = (header: string) => ({ clientId: 'q', permit: { kind: 'question', to: 'a', what: 'other', detail: '', expires: 1, questions: ['Which size?', 'With what?'].map((question) => ({ header, question, options: [] })) } });
    for (const header of ['Drink', '']) await answerPermit(CHAT, asked(header), 'once', ['Small', 'Mint']);
    assert.deepEqual(texts, ['Drink: Small\nDrink: Mint', 'Small\nMint']);
  });

  test('a photo sent on its own can carry the urgency and the quote of its message box', async () => {
    const CHAT = 31;
    const open = await chatWithBo(CHAT);
    const sent: Sent[] = [];
    globalThis.fetch = async (url, init) => {
      if (String(url) === `/api/conversations/${CHAT}/files`) return Response.json({ id: 'f'.repeat(22), url: 'https://files.test/up' });
      if (String(url) === 'https://files.test/up') return new Response(null);
      sent.push(JSON.parse(String(init?.body)) as Sent);
      return stored(CHAT, 1, sent[0]!);
    };
    const quote = { id: 4, senderId: BO, text: 'Send me a photo of the whiteboard.' };
    await sendFile(CHAT, photo, true, quote);
    assert.equal(sent[0]!.urgent, true);
    assert.deepEqual((await open(sent[0]!)).replyTo, quote);
  });

  test('a file that an earlier version uploaded but never sent goes up again, with its hash (D-354)', async () => {
    const CHAT = 35;
    const open = await chatWithBo(CHAT);
    const sent: Sent[] = [];
    globalThis.fetch = async (url, init) => {
      if (String(url) === `/api/conversations/${CHAT}/files`) return Response.json({ id: 'n'.repeat(22), url: 'https://files.test/up' });
      if (String(url) === 'https://files.test/up') return new Response(null);
      sent.push(JSON.parse(String(init?.body)) as Sent);
      return stored(CHAT, 1, sent[0]!);
    };
    await sendContent(CHAT, { text: '📷 Photo', file: { ...photo.file, id: 'f'.repeat(22), key: 'k'.repeat(43) } }, false, undefined, photo.blob);
    const { id, hash } = (await open(sent[0]!)).file!;
    assert.deepEqual([id, hash], ['n'.repeat(22), (await encryptFile(new Uint8Array(await photo.blob.arrayBuffer()))).hash]);
  });

  test("an upload that ends after sign-out writes nothing of the file back on the device (D-051)", async () => {
    const CHAT = 32;
    await chatWithBo(CHAT);
    let finish: (() => void) | undefined;
    globalThis.fetch = async (url) => {
      if (String(url) === `/api/conversations/${CHAT}/files`) return Response.json({ id: 'f'.repeat(22), url: 'https://files.test/up' });
      if (String(url) !== 'https://files.test/up') return Response.json({ error: 'Chat not found.' }, { status: 404 });
      await new Promise<void>((resolve) => (finish = resolve));
      return new Response(null);
    };
    const sending = sendFile(CHAT, photo, false, null);
    while (!finish) await new Promise((resolve) => setTimeout(resolve, 5));
    await sessionExpired();
    finish();
    await sending;
    assert.deepEqual([...rows.keys()].filter((key) => key.startsWith('unsent:')), []);
  });
});

describe('Signing out, in client/src/chat/core.ts (D-072)', () => {
  const endpoint = 'https://push.test/this-device';
  const subscribed = { getSubscription: async () => ({ endpoint }) };
  let calls: string[] = [];
  afterEach(() => Reflect.deleteProperty(navigator, 'serviceWorker'));

  async function signOutWith(pushManager: object | undefined, ready?: Promise<never>) {
    const registration = { pushManager };
    const serviceWorker = { register: async () => registration, getRegistration: async () => registration, ready: ready ?? registration };
    Object.assign(navigator, { sendBeacon: noop, serviceWorker });
    globalThis.fetch = async (url, init) => {
      if (String(url).startsWith('/api/bootstrap')) return Response.json({ me: person(1) });
      calls.push(`${url} ${init?.body ?? ''}`.trim());
      return new Response(null, { status: 204 });
    };
    calls = [];
    rows.set('chat:1:k1', 'a key');
    await startChat(() => calls.push('the sign-in form'));
    await Promise.race([signOut(), new Promise((_, reject) => setTimeout(reject, 1000, new Error('signing out still waits')))]);
    assert.deepEqual([...rows.keys()], []);
  }

  test('a browser without push signs out, and has no push to turn off', async () => {
    await signOutWith(undefined);
    await disablePushHere();
    assert.deepEqual(calls, ['the sign-in form', '/api/auth/logout {}']);
  });

  test("with push, the server drops this device's subscription while the session still lives", async () => {
    await signOutWith(subscribed);
    assert.deepEqual(calls, ['the sign-in form', `/api/auth/logout {"endpoint":"${endpoint}"}`]);
  });

  test('push that refuses or fails holds nothing up', async () => {
    const refuse = () => {
      throw new Error('Push is off.');
    };
    await signOutWith({ getSubscription: refuse });
    assert.deepEqual(calls, ['the sign-in form', '/api/auth/logout {}']);
    await signOutWith({ getSubscription: async () => refuse() });
    assert.deepEqual(calls, ['the sign-in form', '/api/auth/logout {}']);
  });

  test('a first service worker that is still installing holds nothing up', async () => {
    await signOutWith({ getSubscription: async () => null }, new Promise<never>(noop));
    assert.deepEqual(calls, ['the sign-in form', '/api/auth/logout {}']);
  });
});

describe('Subscribing to push, in client/src/push.ts', () => {
  let made: number;
  let current: object | null;
  const subscribe = async () => {
    const endpoint = `https://push.test/${made++}`;
    return (current = { endpoint, toJSON: () => ({ endpoint }), unsubscribe: async () => ((current = null), true) });
  };
  // The page keeps the first registration that it gets.
  const registration = { pushManager: { getSubscription: async () => current, subscribe } };

  async function withPush(answer: (path: string, endpoint: string) => Response, work: () => Promise<void>) {
    [made, current] = [1, null];
    Object.assign(navigator, { serviceWorker: { register: async () => registration, getRegistration: async () => registration, ready: registration } });
    const { window } = globalThis as unknown as { window: object };
    Object.assign(window, { Notification: noop, PushManager: noop });
    Object.assign(globalThis, { Notification: { permission: 'granted', requestPermission: async () => 'granted' } });
    globalThis.fetch = async (url, init) =>
      String(url).endsWith('/config') ? Response.json({ vapidPublicKey: 'AQAB' }) : answer(String(url), JSON.parse(String(init?.body)).endpoint);
    try {
      await work();
    } finally {
      for (const [from, name] of [[navigator, 'serviceWorker'], [window, 'Notification'], [window, 'PushManager'], [globalThis, 'Notification']] as const) Reflect.deleteProperty(from, name);
    }
  }

  test('a browser whose subscription another account holds makes a new one by itself (D-140)', async () => {
    const answers: string[] = [];
    const answer = (_path: string, endpoint: string) => {
      const taken = endpoint === 'https://push.test/1';
      answers.push(`${endpoint} ${taken ? 'refused' : 'kept'}`);
      return taken ? Response.json({ code: 'endpoint_taken' }, { status: 409 }) : new Response(null, { status: 204 });
    };
    await withPush(answer, async () => {
      await subscribe();
      await syncPushSubscription();
      await syncPushSubscription();
    });
    assert.deepEqual(answers, ['https://push.test/1 refused', 'https://push.test/2 kept', 'https://push.test/2 kept']);
  });

  test('push that a person turned off here stays off at the next start, until they turn it on, and an expired session turns nothing off for good (K-439)', async () => {
    const told: string[] = [];
    const answer = (path: string, endpoint: string) => (told.push(`${path} ${endpoint}`), new Response(null, { status: 204 }));
    await withPush(answer, async () => {
      await syncPushSubscription();
      await disablePushHere();
      await syncPushSubscription();
      assert.equal((await turnOffPushHere()).subscribed, false);
      const before = told.length;
      await syncPushSubscription();
      assert.deepEqual(told.slice(before), []);
      assert.equal((await enableNotifications()).subscribed, true);
      await syncPushSubscription();
    });
    assert.deepEqual(told, [
      '/api/push/subscribe https://push.test/1',
      '/api/push/unsubscribe https://push.test/1',
      '/api/push/subscribe https://push.test/2',
      '/api/push/unsubscribe https://push.test/2',
      '/api/push/subscribe https://push.test/3',
      '/api/push/subscribe https://push.test/3',
    ]);
  });
});

describe('Read pointers on the page, in client/src/chat/core.ts', () => {
  test('a chat whose messages could not load stays unread, and its urgent alert waits', async () => {
    const [ME, BO, CHAT] = [1, 3, 33];
    const newest = { id: 9, conversationId: CHAT, senderId: BO, kind: 'message', urgent: true, createdAt: 1, clientId: 'c9', text: 'Call me', security: 'encrypted' };
    actions.reset();
    actions.bootstrap({ me: person(ME), users: [person(ME), person(BO)], projects: [], conversations: [chatWith(CHAT, [ME, BO], { lastMessage: newest, unread: 3 })], docs: [], docsSeen: {} });
    actions.addUrgent(newest);
    const asked: string[] = [];
    globalThis.fetch = async (url, init) => (asked.push(`${init?.method} ${url}`), Response.json({ error: 'Try again.' }, { status: 503 }));
    await loadChat(CHAT);
    markRead(CHAT);
    assert.deepEqual(asked, [`GET /api/conversations/${CHAT}/messages?`]);
    assert.equal(store.get().conversations[CHAT].unread, 3);
    assert.equal(store.get().urgent.length, 1);

    globalThis.fetch = async (url, init) => (asked.push(`${init?.method} ${url}`), Response.json(init?.method === 'GET' ? [{ ...newest, body: 'Call me', envelope: null }] : {}));
    await loadOlder(CHAT);
    markRead(CHAT);
    assert.equal(asked.at(-1), `POST /api/conversations/${CHAT}/read`);
    assert.equal(store.get().conversations[CHAT].unread, 0);
    assert.deepEqual(store.get().urgent, []);
  });
});

describe('Session steps on the page, in client/src/chat/core.ts', () => {
  test("signing in again in the same tab loads an agent chat's steps again (R-072)", async () => {
    const [ME, AGENT, CHAT] = [1, 2, 34];
    const asked: string[] = [];
    globalThis.fetch = async (url) => (asked.push(String(url)), Response.json([]));
    const signIn = () => actions.bootstrap({ me: person(ME), users: [person(ME), person(AGENT, ME)], projects: [], conversations: [chatWith(CHAT, [ME, AGENT])], docs: [], docsSeen: {} });
    signIn();
    await loadSteps(CHAT, 5);
    await sessionExpired();
    signIn();
    await loadSteps(CHAT, 5);
    const steps = `/api/conversations/${CHAT}/messages?events=1`;
    assert.deepEqual(asked, [steps, steps]);
  });

  test("a pairing's old account counts only when it is one of the owner's own agents (D-236)", async () => {
    const [ME, MINE, THEIRS, OTHER] = [1, 2, 3, 4];
    actions.bootstrap({ me: person(ME), users: [person(ME), person(MINE, ME), person(THEIRS, OTHER), person(OTHER)], projects: [], conversations: [], docs: [], docsSeen: {} });
    const code = newPairingCode();
    const { publicKeys: keys } = await createIdentity();
    const proof = await pairingProof(code, keys);
    const named = async (id: number) => {
      const replaces = await sealReplaces(code, keys, id);
      globalThis.fetch = async () => Response.json({ keys, proof, approved: null, replaces });
      return (await pairingKeys(code))?.replaces?.id;
    };
    assert.equal(await named(MINE), MINE);
    assert.equal(await named(THEIRS), undefined, "another owner's agent");
    assert.equal(await named(OTHER), undefined, 'a person');
  });

  test('the agent a pairing replaced goes only once the new one checked in (D-236)', async () => {
    const [ME, OLD, NEW] = [1, 2, 3];
    await keyring.adopt(ME, await createIdentity());
    const world = { me: person(ME), projects: [], conversations: [], docs: [], docsSeen: {} };
    actions.bootstrap({ ...world, users: [person(ME), person(OLD, ME), person(NEW, ME)] });
    const asked: string[] = [];
    globalThis.fetch = async (url, init) => (asked.push(`${init?.method} ${url}`), new Response(null, { status: 204 }));
    const gone = replaceAgent(store.get().users[OLD], NEW);
    await new Promise(setImmediate);
    assert.deepEqual(asked, [], 'a pairing the machine never finished removes nothing');
    actions.bootstrap({ ...world, users: [person(ME), person(OLD, ME), { ...person(NEW, ME), lastSeen: Date.now() }] });
    await gone;
    assert.deepEqual(asked, [`DELETE /api/agents/${OLD}`]);
  });
});
