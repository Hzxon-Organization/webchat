import { local } from './fakeBrowser.ts';
import { rows } from './fakeDisk.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import { registerHooks } from 'node:module';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { AgentClient } from '../agent/client.ts';
import type { WebChatApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import { cardText } from '../shared/board.ts';
import { textHash } from '../shared/e2ee.ts';
import type { DocRevisionDTO } from '../shared/types.ts';
import { createTestApp } from './database.ts';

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
const REFUSED = "Error: The server changed this chat's members.";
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
let home: string;
let bo: AgentClient;
let mallory: AgentClient;
const tabs: Array<{ sessionExpired: () => Promise<unknown> }> = [];
let opened = 0;

async function openTab() {
  const name = ++opened;
  const [core, members, docs, context, board, account, { generalOf, store }] = await Promise.all(
    ['chat/core', 'chat/members', 'docs', 'context', 'board', 'e2ee/account', 'store'].map((file) => import(`../client/src/${file}.ts?tab=${name}`)),
  );
  const tab = {
    ...core, ...members, ...docs, ...context, ...board, account, store,
    launch: async () => assert.deepEqual(await core.startChat(noop), { status: 'ready' }),
    doc: (id: string) => store.get().docs[id],
    general: (projectId: number): number => generalOf(store.get(), projectId).id,
    openNew: (id: string) => docs.beginEditing(store.get().docs[id], docs.newSectionId(), '', 2, true, () => true),
    async hears(done: () => unknown) {
      await until(async () => (await core.syncNow(), done()));
    },
    text: async (id: string, section: string) => (await docs.loadSections(store.get().docs[id])).find((s: { id: string }) => s.id === section)?.text,
  };
  tabs.push(tab);
  return tab;
}
type Tab = Awaited<ReturnType<typeof openTab>>;

const revisionsOf = async (docId: string) =>
  (await app.sql.query<{ id: number; doc_id: string; section: string; author_id: number; envelope: string }>('SELECT * FROM webchat.doc_revisions WHERE doc_id = $1 ORDER BY id', [docId])).map(
    (r) => ({ id: r.id, docId: r.doc_id, section: r.section, authorId: r.author_id, envelope: JSON.parse(r.envelope), createdAt: 0, updatedAt: 0 }) as DocRevisionDTO,
  );
async function readBy(reader: AgentClient, docId: string) {
  await reader.sync();
  const doc = reader.docs.find((d) => d.id === docId);
  if (!doc) return [];
  const contents = await Promise.all((await revisionsOf(docId)).map(async (r) => ({ section: r.section, content: await reader.openDoc(doc, r) })));
  return contents.flatMap(({ section, content }) => (content && (section !== 'title' || content.text === SECRET) ? [content.text] : []));
}

const outcome = (work: Promise<unknown>) => work.then(() => 'saved', String);
async function refuses(docId: string, ...saves: Array<() => Promise<unknown>>) {
  const said: string[] = [];
  for (const save of saves) said.push(await outcome(save()));
  assert.deepEqual({ said, othersRead: await readBy(mallory, docId) }, { said: saves.map(() => REFUSED), othersRead: [] });
}

const SECRET = 'We present on Friday.';
const TYPED = 'We present on Friday, and Bo speaks first.';
let team = 0;
let other = 0;

before(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-docs-'));
  const config = loadConfig({ PGLITE_DIR: ':memory:', INVITE_CODE: 'friends-only', GITHUB_POLL_SECONDS: '0' });
  app = await createTestApp({ ...config, logger: { info() {}, warn() {}, error() {} } });
  server = http.createServer(app.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const signUp = (name: string) => AgentClient.signUp(path.join(home, `${name}.json`), { server: base, username: name, password: PASSWORD, kdfIterations: 1000 }, name, 'friends-only');
  [bo, mallory] = await Promise.all([signUp('bob'), signUp('mallory')]) as [AgentClient, AgentClient];
  const tab = await openTab();
  await tab.account.register({ username: 'alice', displayName: 'Alice', password: PASSWORD, inviteCode: 'friends-only' });
  await tab.launch();
  await tab.hears(() => tab.store.get().users[mallory.id]);
  const teams = [await tab.createProject('Team', [bo.id]), await tab.createProject('Other', [mallory.id])];
  [team, other] = teams.map((id) => tab.store.get().conversations[id].projectId) as [number, number];
});
after(async () => {
  server.closeAllConnections();
  server.close();
  await app.close();
  await fs.rm(home, { recursive: true, force: true });
});
beforeEach(async () => {
  for (const tab of tabs.splice(0)) await tab.sessionExpired();
  for (const map of [rows, local, cookies]) map.clear();
  await app.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'docs:%'");
});

async function signedIn() {
  const tab = await openTab();
  await tab.account.signIn('alice', PASSWORD);
  await tab.launch();
  await tab.hears(() => tab.store.get().projects[other]);
  return tab;
}

async function withDoc() {
  const tab = await signedIn();
  const id: string = await tab.createDoc(team, 'Demo day', [SECRET]);
  await tab.hears(() => tab.doc(id));
  const [section] = await tab.loadSections(tab.doc(id));
  return { tab, id, section };
}

// The server names the chat of a doc, and nothing signs that name.
async function listUnder(projectId: number, tab: Tab, id: string) {
  const chat = tab.general(projectId);
  await app.sql.query('UPDATE webchat.docs SET conversation_id = $1, version = version + 1 WHERE id = $2', [chat, id]);
  await tab.hears(() => tab.doc(id)?.conversationId === chat);
}
const ways = [
  ['', async () => undefined],
  [', also when the other team signed a title for it', async (id: string) => {
    await mallory.sync();
    await mallory.editSection(mallory.docs.find((d) => d.id === id)!, 'title', () => ({ text: 'Demo day' }));
  }],
] as const;

const BOARDS = [['roadmap', 'R'], ['decisions', 'D']] as const;
const draftOf = (kind: 'R' | 'D', title: string) => ({ kind, title, body: 'Why: it is due.', verdict: 'clear' as const, checked: 'Read.' });
const addCard = (tab: Tab, id: string, draft: ReturnType<typeof draftOf>) =>
  tab.addCard(tab.doc(id), tab.newSectionId(), draft.kind, (card: string) => cardText(card, draft.title, tab.NEW_STATUS[draft.kind], tab.withChecked(draft.title, draft.body, draft)));

const showsNothing = async (tab: Tab, id: string) => {
  await tab.hears(() => tab.doc(id));
  const shown = (await tab.loadSections(tab.doc(id))) as Array<{ failed: boolean }>;
  assert.deepEqual([tab.doc(id).name, shown.every((s) => s.failed)], ['Doc that could not be decrypted', true]);
};

describe('A doc is written only for the team it belongs to, in client/src/e2ee/keyring.ts', () => {
  for (const [how, sign] of ways) {
    test(`a section that is open in the editor${how}`, async () => {
      const { tab, id, section } = await withDoc();
      const editing = await tab.beginEditing(tab.doc(id), section.id, section.text, section.pos, false, () => true);
      await listUnder(other, tab, id);
      await sign(id);
      await refuses(id, () => tab.saveSection(tab.doc(id), section.id, { text: TYPED, pos: editing.pos }));
      await showsNothing(tab, id);

      await listUnder(team, tab, id);
      await tab.saveSection(tab.doc(id), section.id, { text: TYPED, pos: editing.pos });
      assert.equal(await tab.text(id, section.id), TYPED, 'with its team named again, it saves');
    });

    test(`a new section, open in the editor or added after${how}`, async () => {
      const { tab, id } = await withDoc();
      const open = await tab.openNew(id);
      await listUnder(other, tab, id);
      await sign(id);
      const next = await tab.openNew(id);
      await refuses(id, ...[open, next].map((editing) => () => tab.saveSection(tab.doc(id), editing.id, { text: TYPED, pos: editing.pos })));
    });

    test(`an earlier version that is brought back${how}`, async () => {
      const { tab, id, section } = await withDoc();
      await tab.replaceSection(tab.doc(id), section.id, { text: 'Nothing here.', pos: 1 });
      const [, first] = await tab.sectionHistory(tab.doc(id), section.id);
      assert.equal(first.content.text, SECRET);
      await listUnder(other, tab, id);
      await sign(id);
      await refuses(id, () => tab.restoreSection(tab.doc(id), section, first.content.text));
    });

    test(`a card that a form or an agent adds, and one that moves${how}`, async () => {
      for (const [column, kind] of BOARDS) {
        const tab = await signedIn();
        const { id } = await tab.createBoard(team, column);
        await tab.hears(() => tab.doc(id));
        const draft = draftOf(kind, SECRET);
        await addCard(tab, id, draft);
        const [card] = await tab.boardCards(tab.doc(id));
        await listUnder(other, tab, id);
        await sign(id);
        await refuses(id, () => addCard(tab, id, draft), () => tab.addDraft(tab.doc(id), draft), () => tab.replaceSection(tab.doc(id), card.id, { text: card.text, pos: card.pos, removed: true }));
        await tab.deleteDoc(id);
        await tab.sessionExpired();
      }
    });

    test(`its name, and an entry of the team's context${how}`, async () => {
      const { tab, id } = await withDoc();
      const library = await tab.createMarked(team, 'Context', { context: true }, (docs: Record<string, unknown>) => tab.libraryDoc(docs, tab.store.get().conversations, team));
      await tab.hears(() => tab.doc(library.id));
      const entry = { name: 'Rules', bundle: { id: 'f'.repeat(32), key: 'k'.repeat(43), size: 1 }, files: [{ path: 'rules.md', size: 1 }] };
      for (const doc of [id, library.id]) {
        await listUnder(other, tab, doc);
        await sign(doc);
      }
      await refuses(id, () => tab.replaceSection(tab.doc(id), 'title', { text: SECRET }));
      await refuses(library.id, () => tab.approve(tab.doc(library.id), { id: tab.newSectionId(), newest: entry }));
      await tab.deleteDoc(library.id);
    });

    test(`what this device kept as a draft, after a reload, in a second tab and after a sign-out${how}`, async () => {
      const { tab, id, section } = await withDoc();
      const second = await openTab();
      await second.launch();
      tab.saveDraft(tab.draftName(id, section.id), TYPED);
      await until(() => rows.has(`draft:${tab.draftName(id, section.id)}`));
      await listUnder(other, tab, id);
      await sign(id);
      const reloaded = await openTab();
      await reloaded.launch();
      for (const page of [second, reloaded]) {
        await page.hears(() => page.doc(id)?.conversationId === page.general(other));
        const editing = await page.beginEditing(page.doc(id), section.id, '', 1, false, () => true);
        assert.equal(editing.text, TYPED);
        await refuses(id, () => page.saveSection(page.doc(id), section.id, { text: editing.text, pos: 1 }));
        await page.stopEditing(editing.session);
      }
      await tab.signOut();
      const again = await signedIn();
      await showsNothing(again, id);
      await refuses(id, () => again.replaceSection(again.doc(id), again.newSectionId(), { text: TYPED, pos: 1 }));
    });
  }

  test('on a device that sees it for the first time, none of whose sections are for the team it is listed in', async () => {
    const { tab, id } = await withDoc();
    await listUnder(other, tab, id);
    await tab.signOut();
    rows.clear();
    const fresh = await signedIn();
    await showsNothing(fresh, id);
    const editing = await fresh.openNew(id);
    await refuses(id, () => fresh.saveSection(fresh.doc(id), editing.id, { text: TYPED, pos: 2 }));
    await fresh.stopEditing(editing.session);

    await listUnder(team, fresh, id);
    const next = await fresh.openNew(id);
    await fresh.saveSection(fresh.doc(id), next.id, { text: TYPED, pos: 2 });
    assert.deepEqual(await readBy(bo, id), [SECRET, TYPED], 'the wrong name was not remembered');
  });
});

describe('Everyday writing in docs goes on', () => {
  test('a new doc, an edit, a new section, a version brought back and a new name', async () => {
    const { tab, id, section } = await withDoc();
    assert.equal(tab.doc(id).name, 'Demo day');
    await tab.replaceSection(tab.doc(id), section.id, { text: TYPED, pos: 1 });
    const [, first] = await tab.sectionHistory(tab.doc(id), section.id);
    await tab.restoreSection(tab.doc(id), section, first.content.text);
    assert.equal(await tab.text(id, section.id), SECRET);
    const added = await tab.openNew(id);
    await tab.saveSection(tab.doc(id), added.id, { text: 'Slides', pos: 2 });
    await tab.replaceSection(tab.doc(id), 'title', { text: 'Demo day plan' });
    await tab.hears(() => tab.doc(id).name === 'Demo day plan');
    assert.deepEqual(await readBy(bo, id), [SECRET, TYPED, SECRET, 'Slides']);
    assert.deepEqual(await readBy(mallory, id), []);
  });

  test('two people edit one doc, on a device that knew it before and on a new one', async () => {
    const { tab, id, section } = await withDoc();
    await bo.sync();
    await bo.editSection(bo.docs.find((d) => d.id === id)!, section.id, (now) => ({ text: `${now!.text} Bo brings the laptop.`, pos: 1 }));
    await bo.editSection(bo.docs.find((d) => d.id === id)!, 'title', () => ({ text: "Bo's name for it" }));
    await tab.hears(() => tab.doc(id).name === "Bo's name for it");
    await tab.saveSection(tab.doc(id), (await tab.beginEditing(tab.doc(id), section.id, '', 1, false, () => true)).id, { text: TYPED, pos: 1 });
    rows.clear();
    const fresh = await signedIn();
    await fresh.replaceSection(fresh.doc(id), fresh.newSectionId(), { text: 'From my phone', pos: 2 });
    assert.deepEqual((await readBy(bo, id)).slice(-2), [TYPED, 'From my phone']);
  });

  test('a team gets a new key, a new name, a new owner and one channel fewer while the editor is open', async () => {
    const { tab, id, section } = await withDoc();
    const editing = await tab.beginEditing(tab.doc(id), section.id, section.text, 1, false, () => true);
    const channel = await tab.createChannel(team, 'slides');
    await tab.addProjectMembers(team, [mallory.id]);
    await tab.hears(() => tab.store.get().projects[team].memberIds.includes(mallory.id));
    await tab.deleteChannel(team, channel);
    const before = tab.store.get().conversations[tab.general(team)].keyId;
    await tab.removeProjectMember(team, mallory.id);
    await tab.hears(() => tab.store.get().conversations[tab.general(team)].keyId !== before);
    await app.sql.query("UPDATE webchat.projects SET name = 'Renamed' WHERE id = $1", [team]);
    await tab.handOverProject(team, bo.id);
    await tab.hears(() => tab.store.get().projects[team].name === 'Renamed' && tab.store.get().projects[team].ownerId === bo.id);
    await tab.saveSection(tab.doc(id), section.id, { text: TYPED, pos: editing.pos });
    assert.equal((await readBy(bo, id)).at(-1), TYPED);
    assert.ok(!(await readBy(mallory, id)).includes(TYPED));
  });

  test("cards on both boards: a new one, an agent's proposal, a move and an earlier version", async () => {
    const { tab } = await withDoc();
    for (const [column, kind] of BOARDS) {
      const { id } = await tab.createBoard(team, column);
      await tab.hears(() => tab.doc(id));
      const draft = draftOf(kind, 'Slides');
      const added = await addCard(tab, id, draftOf(kind, 'First'));
      assert.equal(await tab.addDraft(tab.doc(id), draft), `${kind}-2`);
      const [card] = await tab.boardCards(tab.doc(id));
      const change = { ...draft, title: 'First, again', replaces: { card: added.id, doc: id, section: card.id, seen: await textHash(card.written.trim()) } };
      assert.equal(await tab.addDraft(tab.doc(id), change), added.id);
      await tab.restoreSection(tab.doc(id), card, card.text);
      assert.deepEqual((await tab.boardCards(tab.doc(id))).map((c: { title: string }) => c.title), ['First', 'Slides']);
    }
  });
});
