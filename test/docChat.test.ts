import { FakeElement, local } from './fakeBrowser.ts';
import { rows } from './fakeDisk.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import { registerHooks } from 'node:module';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import * as React from 'react';
import { LocalBench } from '../agent/bench.ts';
import { AgentClient } from '../agent/client.ts';
import type { Harness } from '../agent/harness.ts';
import { Plugin } from '../agent/plugin.ts';
import { freeLock } from '../agent/pluginFiles.ts';
import type { WebChatApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import { cardText } from '../shared/board.ts';
import { pack, type ContextEntry, type LibraryItem } from '../shared/context.ts';
import { newKeyId, newPairingCode, textHash } from '../shared/e2ee.ts';
import type { DocRevisionDTO, FirstChatKeyInput, ProjectDTO } from '../shared/types.ts';
import { newChatKey } from './agentHelpers.ts';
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
Object.assign(globalThis, { React, location: { search: '', pathname: '/', reload: noop } });

const preactName = 'preact';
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
  const [core, members, agent, agents, docs, context, board, account, { keyring }, { actions, channelsOf, generalOf, store }] = await Promise.all(
    ['chat/core', 'chat/members', 'chat/agent', 'agents', 'docs', 'context', 'board', 'e2ee/account', 'e2ee/keyring', 'store'].map((file) => import(`../client/src/${file}.ts?tab=${name}`)),
  );
  const tab = {
    name,
    ...core, ...members, ...agent, ...agents, ...docs, ...context, ...board, account, keyring, channelsOf, store, actions,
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
  const config = loadConfig({ PGLITE_DIR: ':memory:', INVITE_CODE: 'friends-only', GITHUB_POLL_SECONDS: '0', FILES_DIR: path.join(home, 'files') });
  app = await createTestApp({ ...config, logger: { info() {}, warn() {}, error() {} } });
  server = http.createServer(app.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const signUp = (name: string) => AgentClient.signUp(path.join(home, `${name}.json`), { server: base, username: name, password: PASSWORD }, name, 'friends-only');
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
async function newDevice() {
  for (const tab of tabs.splice(0)) await tab.sessionExpired();
  for (const map of [rows, local, cookies]) map.clear();
}
beforeEach(async () => {
  await newDevice();
  await app.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'docs:%' OR key LIKE 'send:%'");
});

async function pageOf(name: string) {
  const tab = await openTab();
  await tab.account.signIn(name, PASSWORD);
  await tab.launch();
  return tab;
}
async function signedIn(name = 'alice', project = other) {
  const tab = await pageOf(name);
  await tab.hears(() => tab.store.get().projects[project]);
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

const ENTRY = { name: 'Rules', bundle: { id: 'f'.repeat(22), key: 'k'.repeat(43), size: 1 }, files: [{ path: 'rules.md', size: 1 }] };
const createLibrary = (tab: Tab, project: number) =>
  tab.createMarked(project, 'Context', { context: true }, (docs: Record<string, unknown>) => tab.libraryDoc(docs, tab.store.get().conversations, project));

const showsNothing = async (tab: Tab, id: string) => {
  await tab.hears(() => tab.doc(id));
  const shown = (await tab.loadSections(tab.doc(id))) as Array<{ failed: boolean }>;
  assert.deepEqual([tab.doc(id).name, shown.every((s) => s.failed)], ['Doc that could not be decrypted', true]);
};

describe('A chat that is open on a page, in client/src/chat/core.ts', () => {
  const shown = (tab: Tab, chat: number): string[] => tab.store.get().messages[chat]?.map((m: { security: string; text: string }) => `${m.security}: ${m.text}`);

  test('a message whose key this device could not take opens once the chat has a new key, without a reload', async () => {
    const alice = await signedIn();
    const chat: number = await alice.startGroupChat('Trip', [bo.id, mallory.id]);
    await mallory.sync();
    const { id } = await mallory.send(chat, { text: 'The train leaves at nine.' });
    await app.sql.query('UPDATE webchat.messages SET created_at = created_at - 60000 WHERE id = $1', [id]);

    await newDevice();
    const bob = await pageOf('bob');
    await bob.hears(() => bob.store.get().conversations[chat]);
    await bob.makeNewKey(chat);
    await bob.leaveGroup(chat);

    await newDevice();
    const page = await signedIn();
    await page.openConversation(chat);
    assert.deepEqual(shown(page, chat), ['failed: ']);
    await page.makeNewKey(chat);
    assert.deepEqual(shown(page, chat), ['encrypted: The train leaves at nine.']);
  });

  test('a read mark that did not get through is sent again, and the chat does not show as unread', async (t) => {
    const alice = await signedIn();
    const [chat, elsewhere] = [await alice.startGroupChat('Trip', [bo.id]), await alice.startGroupChat('Lunch', [bo.id])] as [number, number];
    await alice.openConversation(chat);
    const read = async () => (await app.sql.query<{ last_read_id: number }>('SELECT last_read_id FROM webchat.members WHERE conversation_id = $1 AND user_id = $2', [chat, alice.store.get().me.id]))[0]!.last_read_id;
    const through = globalThis.fetch;
    const lost: string[] = [];
    t.mock.method(console, 'warn', noop);
    t.mock.method(globalThis, 'fetch', async (input: string, init: RequestInit) => {
      if (!input.endsWith('/read') || lost.length) return through(input, init);
      lost.push(input);
      throw new TypeError('Failed to fetch');
    });
    await bo.sync();
    const { id } = await bo.send(chat, { text: 'Did you see this?' });
    await alice.hears(() => lost.length);
    await bo.send(elsewhere, { text: 'And this?' });
    await alice.hears(async () => (await read()) === id);
    assert.equal(alice.store.get().conversations[chat].unread, 0);
    assert.deepEqual(lost, [`/api/conversations/${chat}/read`]);
  });
});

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
      const library = await createLibrary(tab, team);
      await tab.hears(() => tab.doc(library.id));
      for (const doc of [id, library.id]) {
        await listUnder(other, tab, doc);
        await sign(doc);
      }
      await refuses(id, () => tab.replaceSection(tab.doc(id), 'title', { text: SECRET }));
      await refuses(library.id, () => tab.replaceSection(tab.doc(library.id), tab.newSectionId(), { text: ENTRY.name, entry: ENTRY }));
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

async function openDocPage(tab: Tab, id: string) {
  const { render: draw } = await import(preactName);
  const [{ DocView }, { ConfirmHost }] = await Promise.all(['DocView', 'ConfirmHost'].map((file) => import(`../client/src/components/${file}.tsx?tab=${tab.name}`)));
  tab.actions.setDocOpen(id);
  const root = new FakeElement('main');
  const show = () => draw(React.createElement('div', null, React.createElement(DocView, { doc: tab.doc(id) }), React.createElement(ConfirmHost)), root);
  show();
  type Field = FakeElement & { value: string; disabled: boolean };
  const words = () => root.all().map((el) => el.data).join(' ');
  const button = (label: string) => root.all().findLast((el) => el.localName === 'button' && [(el as { 'aria-label'?: string })['aria-label'], ...el.all().map((e) => e.data)].includes(label)) as Field | undefined;
  const box = () => root.all().find((el) => el.localName === 'textarea') as Field | undefined;
  const shows = (text: string) => until(() => (show(), words().includes(text)));
  return {
    box,
    button,
    words,
    shows,
    press: async (label: string) => {
      await until(() => (show(), button(label) && !button(label)!.disabled));
      button(label)!.click();
    },
    type: async (text: string) => {
      await until(box);
      box()!.value = text;
      box()!.dispatchEvent(new Event('input'));
    },
    close: () => draw(null, root),
  };
}
const later = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const editOf = (tab: Tab, id: string, section: { id: string; text: string }, take = false) => tab.beginEditing(tab.doc(id), section.id, section.text, 1, false, () => true, take);

describe('Text typed in a doc is kept, and replaces nothing its person did not see (K-458, K-459, K-461)', () => {
  test('a draft of a section that a teammate changed since waits for its person, who sees the newer text', async () => {
    const { tab, id, section } = await withDoc();
    tab.saveDraft(tab.draftName(id, section.id), TYPED, section.text);
    const editBo = async (text: string) => {
      await bo.sync();
      await bo.editSection(bo.docs.find((d) => d.id === id)!, section.id, () => ({ text, pos: 1 }));
    };
    await editBo('We present on Monday.');
    await tab.hears(() => tab.doc(id).version > 1);

    const page = await openDocPage(tab, id);
    await page.press('Edit section');
    await page.shows('This text changed after you wrote yours');
    assert.equal(page.box()!.value, TYPED);
    assert.match(page.words(), /We present on Monday\./, 'the newer text shows beside it');
    await page.type(`${TYPED} Maybe.`);
    await later(1300);
    assert.equal(await tab.text(id, section.id), 'We present on Monday.', 'nothing saves by itself');
    page.close();
    await later(50);
    assert.equal(await tab.text(id, section.id), 'We present on Monday.', 'nor when the page closes');

    const again = await openDocPage(tab, id);
    await again.press('Edit section');
    await again.shows('This text changed after you wrote yours');
    assert.equal(again.box()!.value, `${TYPED} Maybe.`);
    await again.press('Done');
    await until(async () => (await tab.text(id, section.id)) === `${TYPED} Maybe.`);
    assert.deepEqual((await tab.sectionHistory(tab.doc(id), section.id)).map((r: { content: { text: string } }) => r.content.text), [`${TYPED} Maybe.`, 'We present on Monday.', SECRET]);
    again.close();
    await until(() => !rows.has(`draft:${tab.draftName(id, section.id)}`));
  });

  test('a draft of a section that nobody changed goes on, and the newer text can take its place', async () => {
    const { tab, id, section } = await withDoc();
    tab.saveDraft(tab.draftName(id, section.id), TYPED, section.text);
    const mine = await editOf(tab, id, section);
    assert.deepEqual([mine.text, mine.changed], [TYPED, false]);
    await tab.stopEditing(mine.session);

    tab.saveDraft(tab.draftName(id, section.id), TYPED);
    const page = await openDocPage(tab, id);
    await page.press('Edit section');
    await page.shows('This text changed after you wrote yours');
    await page.press('Use the newer text');
    await page.shows('What you wrote here is lost.');
    await page.press('Use the newer text');
    await until(() => page.box()?.value === SECRET);
    assert.doesNotMatch(page.words(), /changed after you wrote/);
    page.close();
    await until(() => !rows.has(`draft:${tab.draftName(id, section.id)}`));
  });

  test('a new section that never reached the server comes back in the next one', async () => {
    const { tab, id } = await withDoc();
    const page = await openDocPage(tab, id);
    await page.press('Add a section');
    await until(page.box);
    const online = globalThis.fetch;
    globalThis.fetch = async () => {
      throw new TypeError('Failed to fetch');
    };
    try {
      await page.type(TYPED);
      await page.shows('Cannot reach the server.');
      page.close();
      await later(50);
    } finally {
      globalThis.fetch = online;
    }
    const again = await openDocPage(tab, id);
    await again.press('Go on with your new section');
    await until(again.box);
    assert.equal(again.box()!.value, TYPED);
    await again.press('Done');
    await until(async () => (await tab.loadSections(tab.doc(id))).length === 2);
    await until(() => again.button('Add a section') && !again.box());
    again.close();
    assert.deepEqual((await tab.loadSections(tab.doc(id))).map((s: { text: string }) => s.text), [SECRET, TYPED]);
  });

  test('one tab edits a section at a time, and one that takes it over starts a new version', async () => {
    const { tab, id, section } = await withDoc();
    const first = await editOf(tab, id, section);
    await tab.saveSection(tab.doc(id), section.id, { text: 'From my first tab', pos: 1 });
    const second = await openTab();
    await second.launch();
    await second.hears(() => second.doc(id));

    await assert.rejects(editOf(second, id, section), /You are editing this section in another tab or on another device/);
    await assert.rejects(second.replaceSection(second.doc(id), section.id, { text: 'Restored', pos: 1 }), /in another tab/);
    await assert.rejects(second.saveSection(second.doc(id), section.id, { text: 'Over it', pos: 1 }), /somewhere else/);
    await tab.saveSection(tab.doc(id), section.id, { text: 'Still from my first tab', pos: 1 });

    const page = await openDocPage(second, id);
    await page.press('Edit section');
    await page.shows('Edit here instead?');
    await page.press('Edit here');
    await until(page.box);
    assert.equal(page.box()!.value, 'Still from my first tab', 'it starts from what the first tab saved');
    await page.type('From my second tab');
    await until(async () => (await second.text(id, section.id)) === 'From my second tab');
    await assert.rejects(tab.saveSection(tab.doc(id), section.id, { text: 'Over the second', pos: 1 }), /somewhere else/);
    await tab.stopEditing(first.session);
    await page.type('From my second tab, again');
    await until(async () => (await second.text(id, section.id)) === 'From my second tab, again');
    page.close();
    assert.deepEqual((await second.sectionHistory(second.doc(id), section.id)).map((r: { content: { text: string } }) => r.content.text), ['From my second tab, again', 'Still from my first tab', SECRET]);
  });

  test('what is typed in a tab whose section another tab took comes back, whatever that tab writes', async () => {
    const { tab, id, section } = await withDoc();
    const first = await openDocPage(tab, id);
    await first.press('Edit section');
    await until(first.box);
    const other = await openTab();
    await other.launch();
    await other.hears(() => other.doc(id));
    const second = await openDocPage(other, id);
    await second.press('Edit section');
    await second.press('Edit here');
    await until(second.box);
    await first.type(TYPED);
    await first.shows('comes back when you edit it again');
    await second.type('From my second tab');
    await until(async () => (await other.text(id, section.id)) === 'From my second tab');
    await second.press('Done');
    await until(() => second.button('Add a section') && !second.box());
    await first.press('Edit section');
    await until(first.box);
    assert.equal(first.box()!.value, TYPED);
    await first.shows('This text changed after you wrote yours');
    await first.press('Done');
    await until(async () => (await tab.text(id, section.id)) === TYPED);
    await until(() => first.button('Add a section') && !first.box());
    await first.press('Edit section');
    await until(first.box);
    assert.equal(first.box()!.value, TYPED);
    assert.doesNotMatch(first.words(), /This text changed/, 'and only once');
    await first.press('Cancel');
    first.close();
    second.close();
  });

  test('a new card waits while another tab of the same person adds one', async () => {
    const tab = await signedIn();
    const { id } = await tab.createBoard((await newTeam(tab)).project, 'decisions');
    await tab.hears(() => tab.doc(id));
    const second = await openTab();
    await second.launch();
    await second.hears(() => second.doc(id));
    const adding = await second.startEditing(id, 'title');
    const made = addCard(tab, id, draftOf('D', SECRET));
    await later(100);
    await second.stopEditing(adding);
    assert.match((await made).id, /^D-/);
  });

  test('a tab that closes lets go of its section at once', async () => {
    const { tab, id, section } = await withDoc();
    await editOf(tab, id, section);
    const { tabId } = await import(`../client/src/api.ts?tab=${tab.name}`);
    const second = await openTab();
    await second.launch();
    await second.hears(() => second.doc(id));
    await assert.rejects(editOf(second, id, section), /in another tab/);
    await fetch('/api/away', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tabId }) });
    await second.stopEditing((await editOf(second, id, section)).session);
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

  test('a doc that is deleted while it is open says so (K-502)', async () => {
    const { tab, id } = await withDoc();
    const other = await openTab();
    await other.launch();
    const said = () => tab.store.get().toasts.map((t: { title: string; body: string }) => `${t.title}: ${t.body}`);
    tab.store.set((s: object) => ({ ...s, docOpen: id }));
    await other.deleteDoc(id);
    await tab.hears(() => tab.store.get().docOpen === null);
    assert.deepEqual(said(), ['Demo day: It was deleted, or you were removed.']);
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

async function contextDialog(projectId: number) {
  const preact = 'preact';
  const { render: draw } = await import(preact);
  const [{ ContextDialog }, { ConfirmHost }] = await Promise.all(['ContextDialog', 'ConfirmHost'].map((file) => import(`../client/src/components/${file}.tsx?tab=${opened}`)));
  const root = new FakeElement('main');
  draw(React.createElement('div', null, React.createElement(ContextDialog, { projectId, onClose: noop }), React.createElement(ConfirmHost)), root);
  const button = (label: string) => root.all().find((el) => el.localName === 'button' && el.firstChild?.data === label) as FakeElement & { disabled: boolean };
  return { root, button, close: () => draw(null, root) };
}

describe("The buttons of a team's Context, in client/src/components/ContextDialog.tsx (K-328)", () => {
  const from = (webkitRelativePath: string, text: string) => Object.assign(new File([text], path.basename(webkitRelativePath)), { webkitRelativePath });
  const folder = (text: string) => [from('report/SKILL.md', `---\ndescription: ${text}\n---\n`), from('report/ref/rubric.md', 'Be brief.'), from('report/.DS_Store', '')];
  const [brief, plan] = [new File(['Due on Friday.'], 'brief.md'), new File(['Slides first.'], 'plan.md')];

  test('a folder arrives as a skill with its paths, one of the same name replaces it, and files arrive as files', async () => {
    const tab = await signedIn();
    const { project: projectId } = await newTeam(tab);
    const { root, button, close } = await contextDialog(projectId);
    let onDisk = folder('Version 1');
    for (const input of root.all().filter((el) => el.localName === 'input') as Array<FakeElement & { multiple?: boolean }>) {
      input.addEventListener('click', () => {
        Object.assign(input, { files: input.webkitdirectory ? onDisk : input.multiple ? [brief, plan] : [new File(['Version 1'], 'SKILL.md')] });
        input.dispatchEvent(new Event('change'));
      });
    }
    const added = async (label: string) => {
      await until(() => !button(label).disabled);
      button(label).click();
      await new Promise(setImmediate);
      await until(() => !button(label).disabled);
      const library = await tab.loadLibrary(tab.libraryDoc(tab.store.get().docs, tab.store.get().conversations, projectId));
      return library.map(({ newest: { name, skill, description, files } }: LibraryItem) => ({ name, skill, description, files: files.map((f) => f.path) }));
    };
    const skill = (description: string) => ({ name: 'report', skill: true, description, files: ['SKILL.md', 'ref/rubric.md'] });
    const file = (name: string) => ({ name, skill: undefined, description: undefined, files: [name] });

    assert.deepEqual(await added('Add a folder or skill'), [skill('Version 1')]);
    await tab.hears(() => root.all().some((el) => el.data === 'Version 1'));
    onDisk = folder('Version 2');
    assert.deepEqual(await added('Add a folder or skill'), [skill('Version 2')]);
    await bo.sync();
    const [{ approved }] = (await bo.library(projectId, tab.store.get().me.id)) as [LibraryItem];
    const opens = (await bo.entryFiles(approved!)).map((f) => [f.path, Buffer.from(f.data).toString()]);
    assert.deepEqual(opens, [['SKILL.md', await onDisk[0]!.text()], ['ref/rubric.md', 'Be brief.']], 'a member opens it, which takes the hash that its author signed');
    assert.deepEqual(await added('Add files'), [skill('Version 2'), file('brief.md'), file('plan.md')]);
    close();
  });
});

describe("The owner reads a teammate's skill before approving it, in client/src/components/SkillReview.tsx (K-351)", () => {
  type Files = Record<string, string | Uint8Array>;
  const V1 = { 'SKILL.md': 'Be brief.\nUse the rubric.', 'gone.md': 'Old.', 'rubric.md': 'Ten points.', 'run.sh': 'echo one' };
  const V2 = { 'SKILL.md': 'Be brief.\nUse no rubric.', 'new.py': 'print(1)', 'rubric.md': 'Ten points.', 'run.sh': 'echo one\necho two' };
  const picked = (files: Record<string, string>) => Object.entries(files).map(([name, text]) => ({ path: `report/${name}`, file: new File([text], name) }));

  async function withTeam() {
    const tab = await signedIn();
    const { project } = await newTeam(tab);
    await tab.addEntry(project, [{ path: 'brief.md', file: new File(['Due on Friday.'], 'brief.md') }]);
    const library = () => tab.libraryDoc(tab.store.get().docs, tab.store.get().conversations, project);
    const entry = async (): Promise<LibraryItem | undefined> => (await tab.loadLibrary(library())).find((i: LibraryItem) => i.newest.name === 'report');
    const bosVersion = async (files: Files, hash?: string) => {
      await bo.sync();
      const parts = Object.entries(files).map(([name, data]) => ({ path: name, data: new Uint8Array(Buffer.from(data)) }));
      const data = pack(parts);
      const bundle = { ...(await bo.uploadFile(tab.general(project), data)), size: data.length, ...(hash && { hash }) };
      const doc = bo.docs.find((d) => d.id === library().id)!;
      const content = { text: 'report', entry: { name: 'report', skill: true as const, bundle, files: parts.map((p) => ({ path: p.path, size: p.data.length })) } };
      await bo.editSection(doc, (await entry())?.id ?? tab.newSectionId(), () => content);
      await tab.hears(async () => (await entry())?.newest.bundle.id === bundle.id);
      return bundle.id;
    };
    return { tab, project, library, entry, bosVersion };
  }

  async function reviewing(tab: Tab, project: number) {
    const dialog = await contextDialog(project);
    const { root, button } = dialog;
    const words = (el: FakeElement) => el.all().map((e) => e.data).join('');
    const review = async () => {
      await tab.hears(() => button('Review'));
      button('Review').click();
      await until(() => button('Approve'));
    };
    const folds = () => root.all().filter((el) => el.localName === 'details');
    const read = async () => {
      await until(() => !button('Approve').disabled);
      for (const fold of folds()) Object.assign(fold, { open: true }).dispatchEvent(new Event('toggle'));
      await until(() => folds().every((fold) => fold.all().some((el) => ['pre', 'p'].includes(el.localName))));
      return folds().map((fold) => {
        const [summary, body] = fold.childNodes as [FakeElement, FakeElement];
        return [words(summary), words(body)];
      });
    };
    const said = () => root.all().filter((el) => (el as { role?: string }).role === 'alert').map(words).join();
    return { ...dialog, words, folds, review, read, said };
  }

  test('a new skill opens with SKILL.md first and each file as plain text, and only then can it be approved', async () => {
    const { tab, project, entry, bosVersion } = await withTeam();
    const id = await bosVersion({
      'a.md': '**bold** [link](https://x.test) <img src=x onerror=alert(1)>',
      'SKILL.md': '\ufeffnote\u200b, \u202eback\u2069, tag\u{e0041}, bell\u0007, a\rb\r\nemoji \u26a0\ufe0f \u{1f469}\u200d\u{1f4bb} 1\ufe0f\u20e3\tend',
      'long.txt': 'x'.repeat(256 * 1024 + 1),
      'photo.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      'run\u200b.sh': 'echo one',
    });
    const { root, button, words, folds, review, read, close } = await reviewing(tab, project);
    await tab.hears(() => button('Review'));
    assert.equal(button('Approve'), undefined, 'the row itself approves nothing');
    await review();
    assert.equal(button('Approve').disabled, true, 'its files are not open yet');
    const NOT_SHOWN = 'Not shown: this file is not text, or it is too long. Approve only if you trust it.';
    await until(() => folds().length > 0);
    assert.deepEqual(folds().map((fold) => words(fold).includes(NOT_SHOWN)), [false, false, true, true, false], 'it says so before anyone opens the file');
    assert.deepEqual(await read(), [
      ['SKILL.md81 B', '[U+FEFF]note[U+200B], [U+202E]back[U+2069], tag[U+E0041], bell[U+0007], a[U+000D]b\r\nemoji \u26a0\ufe0f \u{1f469}\u200d\u{1f4bb} 1\ufe0f\u20e3\tend'],
      ['a.md60 B', '**bold** [link](https://x.test) <img src=x onerror=alert(1)>'],
      ['long.txt256 KB', NOT_SHOWN],
      ['photo.png4 B', NOT_SHOWN],
      ['run[U+200B].sh8 B', 'echo one'],
    ]);
    assert.deepEqual(root.all().filter((el) => el.innerHTML || ['img', 'a', 'strong'].includes(el.localName)), []);
    button('Approve').click();
    await tab.hears(async () => (await entry())?.approved);
    assert.equal((await entry())!.approved!.bundle.id, id);
    await tab.hears(() => !button('Review') && !button('Approve'));
    close();
  });

  test('a changed skill shows what is new, changed, gone and the same, and a rejected change brings the approved version back', async () => {
    const { tab, project, entry, bosVersion } = await withTeam();
    await tab.addEntry(project, picked(V1));
    const v1 = (await entry())!.approved!;
    await bosVersion(V2);
    const { button, review, read, close } = await reviewing(tab, project);
    await review();
    assert.deepEqual(await read(), [
      ['SKILL.mdChanged24 B', ' Be brief.\n+Use no rubric.\n-Use the rubric.\n'],
      ['gone.mdRemoved4 B', '-Old.\n'],
      ['new.pyNew8 B', 'print(1)'],
      ['rubric.mdUnchanged11 B', 'Ten points.'],
      ['run.shChanged17 B', ' echo one\n+echo two\n'],
    ]);
    button('Reject').click();
    await tab.hears(() => !button('Review') && !button('Approve'));
    assert.deepEqual([(await entry())!.newest, (await entry())!.approved], [v1, v1]);
    close();
  });

  test('a skill that changes while it is open is neither approved nor rejected, and opens again as it is now', async () => {
    const { tab, project, entry, bosVersion } = await withTeam();
    let id = await bosVersion(V1);
    for (const [decision, shown, next] of [['Approve', V1, V2], ['Reject', V2, V1]] as const) {
      const { button, review, read, said, close } = await reviewing(tab, project);
      await review();
      id = await bosVersion(next);
      assert.equal((await read())[0]![1], shown['SKILL.md'], 'what the owner reads does not change under them');
      button(decision).click();
      await until(said);
      assert.equal(said(), 'This skill changed while you read it. Close this and review it again.');
      assert.deepEqual([(await entry())!.newest.bundle.id, (await entry())!.approved], [id, undefined]);
      close();
    }
    const { button, review, read, close } = await reviewing(tab, project);
    await review();
    assert.equal((await read())[0]![1], V1['SKILL.md']);
    button('Approve').click();
    await tab.hears(async () => (await entry())?.approved?.bundle.id === id);
    close();
  });

  test('a review from before an approval in another tab does not undo it', async () => {
    const { tab, project, library, entry, bosVersion } = await withTeam();
    await tab.addEntry(project, picked(V1));
    const id = await bosVersion(V2);
    const { button, review, said, close } = await reviewing(tab, project);
    await review();
    await tab.approve(library(), await entry());
    button('Reject').click();
    await until(said);
    assert.equal(said(), 'This skill changed while you read it. Close this and review it again.');
    assert.equal((await entry())!.approved?.bundle.id, id);
    close();
  });

  test('when the team changes hands, no skill is reviewed until the list is read again for the new owner', async (t) => {
    const { tab, project, bosVersion } = await withTeam();
    await bosVersion(V1);
    const { button, close } = await reviewing(tab, project);
    const givenTo = async (owner: number) => {
      await app.sql.query('UPDATE webchat.projects SET created_by = $2 WHERE id = $1', [project, owner]);
      await tab.hears(() => tab.store.get().projects[project].ownerId === owner);
    };
    await tab.hears(() => button('Review'));
    await givenTo(bo.id);
    await until(() => !button('Review'));
    let answer: () => void = noop;
    const held = new Promise<void>((resolve) => (answer = resolve));
    const ask = globalThis.fetch;
    let asked = false;
    t.mock.method(globalThis, 'fetch', async (...args: Parameters<typeof fetch>) => {
      if (String(args[0]).endsWith('/words')) await ((asked = true), held);
      return ask(...args);
    });
    await givenTo(tab.store.get().me.id);
    await until(() => asked && !button('Review'));
    answer();
    await until(() => button('Review'));
    close();
  });

  test('a skill whose files are not the signed ones cannot be approved, only rejected', async () => {
    const { tab, project, entry, bosVersion } = await withTeam();
    await bosVersion(V1, 'h'.repeat(43));
    const { button, review, said, close } = await reviewing(tab, project);
    await review();
    await until(said);
    assert.equal(said(), 'This skill was refused: its files are not the ones bob signed. Reject it and ask for it again.');
    assert.equal(button('Approve').disabled, true);
    button('Reject').click();
    await tab.hears(() => !button('Approve'));
    assert.equal(await entry(), undefined);
    close();
  });

  test('a member who does not own the team gets no Review, and can still remove the skill', async () => {
    const { project, bosVersion } = await withTeam();
    await bosVersion(V1);
    await newDevice();
    const tab = await signedIn('bob', project);
    const { root, button, close } = await reviewing(tab, project);
    const bin = () => root.all().find((el) => (el as { 'aria-label'?: string })['aria-label'] === 'Remove report');
    await until(bin);
    assert.deepEqual([button('Review'), button('Approve'), button('Reject')], [undefined, undefined, undefined]);
    bin()!.click();
    await until(() => button('Remove'));
    button('Remove').click();
    await tab.hears(() => !bin());
    close();
  });
});

const chatOf = async (docId: string) => (await app.sql.query<{ conversation_id: number }>('SELECT conversation_id FROM webchat.docs WHERE id = $1', [docId]))[0]!.conversation_id;

async function writeAll(tab: Tab, project: number) {
  const ids: string[] = [await tab.createDoc(project, 'Demo day', [SECRET])];
  for (const [column, kind] of BOARDS) {
    const { id } = await tab.createBoard(project, column);
    await addCard(tab, id, draftOf(kind, SECRET));
    ids.push(id);
  }
  const library = await createLibrary(tab, project);
  await tab.replaceSection(library, tab.newSectionId(), { text: ENTRY.name, entry: ENTRY });
  return [...ids, library.id];
}

async function newTeam(tab: Tab, memberIds = [bo.id]) {
  const first: number = await tab.createProject('New team', memberIds);
  return { first, project: tab.store.get().conversations[first].projectId as number };
}

// Nothing signs a team's list of people or of channels.
async function list(project: number, { conversationId, keyId, wrappedKeys }: FirstChatKeyInput) {
  const now = Date.now();
  await app.sql.transaction(async (tx) => {
    await tx.query('INSERT INTO webchat.project_members (project_id, user_id, added_by, joined_at) VALUES ($1, $2, $2, $3)', [project, mallory.id, now]);
    await tx.query(
      "INSERT INTO webchat.conversations (id, type, title, project_id, created_at, updated_at, key_id) OVERRIDING SYSTEM VALUE VALUES ($1, 'channel', 'plans', $2, 1, 1, $3)",
      [conversationId, project, keyId],
    );
    for (const { userId, iv, data } of wrappedKeys) {
      await tx.query('INSERT INTO webchat.members (conversation_id, user_id, joined_at) VALUES ($1, $2, $3)', [conversationId, userId, now]);
      await tx.query('INSERT INTO webchat.conversation_keys (conversation_id, user_id, wrapped_by, iv, wrapped) VALUES ($1, $2, $3, $4, $5)', [conversationId, userId, mallory.id, iv, data]);
    }
  });
}

describe("A team's docs, boards and context stay in its first channel, in shared/keyring.ts", () => {
  for (const place of ['below', 'above']) {
    test(`with a channel listed later, whose id is ${place} it, and docs in that one`, async () => {
      const tab = await signedIn();
      const everyone = [tab.store.get().me.id, bo.id, mallory.id];
      await mallory.sync();
      const keyBefore = await newChatKey(mallory, everyone);
      const { first, project } = await newTeam(tab);
      await bo.sync();
      await until(async () => JSON.parse(await fs.readFile(path.join(home, 'bob.json'), 'utf8')).generals?.[project]);
      const key = place === 'below' ? keyBefore : await newChatKey(mallory, everyone);
      await list(project, key);
      await mallory.sync();
      const theirs = await Promise.all(
        [{ board: 'roadmap' }, { board: 'decisions' }, { context: true }].map(async (mark) => {
          const doc = { id: newKeyId(), conversationId: key.conversationId };
          await mallory.request('POST', '/docs', { ...doc, revisions: [{ section: 'title', envelope: await mallory.sealDoc(doc, 'title', { text: 'Notes', ...mark } as never) }] });
          return doc.id;
        }),
      );
      await tab.hears(() => theirs.every((id) => tab.doc(id)));

      const reloaded = async () => {
        const page = await openTab();
        await page.launch();
        await page.hears(() => theirs.every((id) => page.doc(id)));
        return page;
      };
      const signedInAgain = async () => {
        await tab.signOut();
        return signedIn('alice', project);
      };
      for (const open of [async () => tab, reloaded, signedInAgain]) {
        const page = await open();
        const ids = await writeAll(page, project);
        assert.deepEqual([await Promise.all(ids.map(chatOf)), page.general(project)], [ids.map(() => first), first]);
        assert.deepEqual(await Promise.all(ids.map((id) => readBy(mallory, id))), [[], [], [], []]);
        assert.equal((await readBy(bo, ids[0]!)).at(-1), SECRET);
        for (const agent of [bo, await AgentClient.load(path.join(home, 'bob.json'))]) {
          await agent.sync();
          const { roadmap, decisions } = await agent.boardDocs(project);
          const context = await agent.library(project, everyone[0]!);
          assert.deepEqual([roadmap?.id, decisions?.id, context[0]?.newest.name], [ids[1], ids[2], 'Rules'], 'an agent finds them too');
        }
        assert.deepEqual(theirs.map((id) => [page.doc(id).name, page.doc(id).board, page.doc(id).context]), theirs.map(() => ['Notes', undefined, undefined]), 'they show as docs');
        await app.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'docs:%'");
      }
    });
  }

  test('also while a list leaves it out', async () => {
    const tab = await signedIn();
    await mallory.sync();
    const key = await newChatKey(mallory, [tab.store.get().me.id, bo.id, mallory.id]);
    const { first, project } = await newTeam(tab);
    await list(project, key);
    const seat = [first, tab.store.get().me.id];
    await app.sql.query('DELETE FROM webchat.members WHERE conversation_id = $1 AND user_id = $2', seat);
    await tab.hears(() => tab.store.get().conversations[key.conversationId] && !tab.store.get().conversations[first]);
    await assert.rejects(tab.createDoc(project, 'Demo day', [SECRET]), /Team not found/);
    await app.sql.query('INSERT INTO webchat.members (conversation_id, user_id, joined_at) VALUES ($1, $2, 1)', seat);
    await tab.hears(() => tab.store.get().conversations[first]);
    assert.equal(await chatOf(await tab.createDoc(project, 'Demo day', [SECRET])), first);
  });

  test('only the sealed title of a doc marks it as a board or as the context', async () => {
    const { tab, id } = await withDoc();
    const general = tab.store.get().conversations[tab.general(team)];
    for (const chat of [general, { ...general, general: false }]) {
      const [doc] = await tab.openDocs([{ ...tab.doc(id), board: 'roadmap', context: true }], [chat], tab.currentLookup());
      assert.deepEqual([doc.name, doc.board, doc.context], ['Demo day', undefined, undefined]);
    }
  });

  test('an agent finds only the docs of the team it is asked about', async () => {
    const tab = await signedIn();
    const board = await tab.createBoard(team, 'roadmap');
    await bo.sync();
    const { project } = await newTeam(tab);
    const nameTeam = (id: number, title: string) => app.sql.query('UPDATE webchat.conversations SET project_id = $1, title = $2, last_event_id = last_event_id + 1 WHERE id = $3', [id, title, tab.general(team)]);
    await nameTeam(project, 'elsewhere');
    await bo.sync();
    await nameTeam(team, 'general');
    await bo.sync();
    assert.deepEqual([await bo.boardDocs(project), await bo.library(project, bo.id)], [{}, []]);
    assert.equal((await bo.boardDocs(team)).roadmap?.id, board.id);
  });

  test('the first list of a team names it once, for all tabs and later lists', async () => {
    const tab = await signedIn();
    const second = await openTab();
    await second.launch();
    const { conversations, projects } = tab.store.get();
    let project = 900;
    const named = async (page: Tab, ...ids: number[]) =>
      (await page.keyring.noteMembers(ids.map((id) => ({ ...conversations[tab.general(team)], id, projectId: project })), [{ ...projects[team], id: project }], () => null)).filter((c: { general: boolean }) => c.general).map((c: { id: number }) => c.id);
    for (const [one, two] of [[tab, second], [second, tab]] as const) {
      project++;
      const [longer, shorter] = await Promise.all([named(one, 949, 950, 951), named(two, 950, 951)]);
      const [first] = longer;
      assert.ok(first === 949 || first === 950);
      assert.deepEqual([longer, shorter], [[first], first === 950 ? [950] : []], 'at the same moment');
      for (const page of [one, two]) assert.deepEqual(await named(page, 948, 949, 950, 951), [first], 'in a later list');
    }
  });
});

describe('Everyday docs, boards and context go to #general', () => {
  test('in a team with several channels, one of them reserved before and made after another, and on a new device', async () => {
    const tab = await signedIn();
    const { first, project } = await newTeam(tab);
    await bo.sync();
    const key = await newChatKey(bo, [tab.store.get().me.id, bo.id]);
    const slides = await tab.createChannel(project, 'slides');
    await bo.request('POST', `/projects/${project}/channels`, { name: 'design', key });
    await tab.hears(() => tab.store.get().conversations[key.conversationId]);
    assert.ok(first < key.conversationId && key.conversationId < slides);
    const ids = await writeAll(tab, project);
    rows.clear();
    const fresh = await signedIn('alice', project);
    await fresh.hears(() => ids.every((id) => fresh.doc(id)));
    assert.deepEqual(await writeAll(fresh, project).then((all) => all.slice(1)), ids.slice(1), 'the boards and the context are found again');
    assert.deepEqual(await Promise.all(ids.map(chatOf)), ids.map(() => first));
    assert.deepEqual(fresh.channelsOf(fresh.store.get(), project).map((c: { refused: boolean }) => c.refused), [false, false, false]);
  });

  test('for someone who joins later, leaves and joins again, and for the next account in the same browser', async () => {
    const guest = await openTab();
    await guest.account.register({ username: 'carol', displayName: 'Carol', password: PASSWORD, inviteCode: 'friends-only' });
    await guest.launch();
    const carol: number = guest.store.get().me.id;
    await guest.signOut();
    const owner = await signedIn();
    const { first, project } = await newTeam(owner);
    const keyAll = async (page: Tab) => {
      for (const chat of page.channelsOf(page.store.get(), project)) await page.makeNewKey(chat.id);
    };
    await owner.createChannel(project, 'slides');
    await owner.hears(() => owner.store.get().users[carol]);
    await owner.addProjectMembers(project, [carol]);
    await owner.signOut();

    const joined = await signedIn('carol', project);
    const [doc] = await writeAll(joined, project);
    await joined.leaveProject(project);
    await joined.hears(() => !joined.store.get().projects[project]);
    await joined.signOut();
    const again = await signedIn('alice', project);
    await keyAll(again);
    await again.addProjectMembers(project, [carol]);
    await again.signOut();

    const back = await signedIn('carol', project);
    const ids = [doc!, ...(await writeAll(back, project))];
    assert.deepEqual(await Promise.all(ids.map(chatOf)), ids.map(() => first));
    await back.deleteAccount();
    const next = await signedIn('alice', project);
    await keyAll(next);
    assert.equal(await chatOf(await next.createDoc(project, 'Demo day', [SECRET])), first);
  });
});

describe("A team's skill loads only as approved by the owner it was ticked under", () => {
  const turns: Array<{ skill?: string; files: string[] }> = [];
  const [BY_BO, BY_MALLORY] = ['Written by Bo', 'Written by Mallory'];
  const files = ['rubric.md'];
  let reportTeam = 0;
  let plugin: Plugin;
  let docId = '';
  let section = '';
  let byBo: ContextEntry;
  let byMallory: ContextEntry;

  const fake: Harness = {
    name: 'Fake',
    asks: false,
    refusal: async () => undefined,
    offers: () => ({ knobs: ['own'], team: true }),
    found: async () => ({ path: '/bin/fake' }),
    apply: async () => undefined,
    async turn({ context }) {
      const skill = context?.team && (await fs.readFile(path.join(context.team, 'skills', 'report', 'SKILL.md'), 'utf8'));
      turns.push({ ...(skill && { skill }), files: context?.files ? await fs.readdir(context.files) : [] });
      return { reply: 'Done.' };
    },
  };

  const libraryIn = (tab: Tab) => tab.libraryDoc(tab.store.get().docs, tab.store.get().conversations, reportTeam);
  const itemIn = async (tab: Tab): Promise<LibraryItem> => (await tab.loadLibrary(libraryIn(tab))).find((i: LibraryItem) => i.newest.skill);
  const skillFolder = (text: string) => [{ path: 'report/SKILL.md', file: new File([text], 'SKILL.md') }];

  async function opens(name: string) {
    const tab = await pageOf(name);
    await tab.hears(() => libraryIn(tab));
    for (const chat of tab.agentChats(tab.store.get())) await tab.loadRest(chat.id);
    return tab;
  }
  const saves = async (who: AgentClient, { approved: _, ...entry }: ContextEntry, approved?: true) => {
    await who.sync();
    await who.editSection(who.docs.find((d) => d.id === docId)!, section, () => ({ text: entry.name, entry: { ...entry, ...(approved && { approved }) } }));
  };
  const handOver = (from: AgentClient, to: AgentClient) => from.request('PUT', `/projects/${reportTeam}/owner`, { userId: to.id });
  const shows = async (tab: Tab, owner: AgentClient, approved: ContextEntry | undefined, ticked: boolean) => {
    await tab.hears(() => tab.store.get().projects[reportTeam].ownerId === owner.id);
    assert.deepEqual([(await itemIn(tab)).approved?.bundle.id, tab.tickedSkills(tab.store.get(), reportTeam, owner.id)], [approved?.bundle.id, ticked ? [section] : []]);
  };
  const sent = (tab: Tab) => tab.hears(() => Object.keys(tab.store.get().pending).length === 0);
  const tick = async (tab: Tab, on = true) => (await tab.noteUse(plugin.client!.id, reportTeam, section, on, 'Use the skill report'), sent(tab));
  const ask = async (tab: Tab): Promise<string> => {
    const chat = await tab.askAgent(plugin.client!.id, reportTeam, undefined, 'Write the report');
    await sent(tab);
    return chat;
  };
  const directChat = (tab: Tab): number => tab.agentChats(tab.store.get())[0].id;
  const goOn = (tab: Tab, chat: string) => tab.tellAgent(directChat(tab), chat, 'reply', 'Go on');
  const loads = async (skill?: string) => {
    const before = turns.length;
    await until(async () => {
      for (const message of await plugin.client!.sync()) await plugin.handle(message);
      return turns.length > before;
    });
    assert.deepEqual(turns.slice(before), [{ ...(skill && { skill }), files }]);
  };

  before(async () => {
    const bosPage = await pageOf('bob');
    const people = await app.sql.query<{ id: number }>("SELECT id FROM webchat.users WHERE username IN ('alice', 'mallory')");
    await bosPage.hears(() => people.every(({ id }) => bosPage.store.get().users[id]));
    const general = await bosPage.createProject('Report', people.map(({ id }) => id));
    reportTeam = bosPage.store.get().conversations[general].projectId;
    await bosPage.addEntry(reportTeam, [{ path: files[0], file: new File(['Be brief.'], files[0]!) }]);
    await bosPage.addEntry(reportTeam, skillFolder(BY_BO));
    await newDevice();

    const mallorysPage = await opens('mallory');
    const item = await itemIn(mallorysPage);
    await mallorysPage.addEntry(reportTeam, skillFolder(BY_MALLORY), item);
    [docId, section, byBo, byMallory] = [libraryIn(mallorysPage).id, item.id, item.newest, (await itemIn(mallorysPage)).newest];
    await newDevice();

    const tab = await opens('alice');
    const code = newPairingCode();
    const dataDir = path.join(home, 'agent');
    plugin = new Plugin({ code: `${base}#${code}`, dataDir, cloneRoot: dataDir, bench: new LocalBench([fake], undefined, dataDir) });
    const starting = plugin.start();
    let pairing: Awaited<ReturnType<Tab['pairingKeys']>>;
    await until(async () => (pairing = await tab.pairingKeys(code)));
    await tab.connectAgent(code, pairing.keys, 'Laptop', [reportTeam]);
    assert.equal(await starting, true);
  });
  after(() => freeLock(path.join(home, 'agent', 'watch.lock')));
  beforeEach(async () => {
    await app.sql.query('UPDATE webchat.projects SET created_by = $1 WHERE id = $2', [bo.id, reportTeam]);
    await saves(bo, byBo, true);
  });

  test('once it is ticked and until it is unticked, also on a second device', async () => {
    const tab = await opens('alice');
    await shows(tab, bo, byBo, false);
    await ask(tab);
    await loads();
    await tick(tab);
    await shows(tab, bo, byBo, true);
    await ask(tab);
    await loads(BY_BO);
    await newDevice();

    const phone = await opens('alice');
    await shows(phone, bo, byBo, true);
    await ask(phone);
    await loads(BY_BO);
    await tick(phone, false);
    await shows(phone, bo, byBo, false);
    await ask(phone);
    await loads();
  });

  test("in the newer version once the owner approves it, while a teammate's change waits", async () => {
    const tab = await opens('alice');
    await tick(tab);
    for (const approved of [undefined, true] as const) {
      await saves(mallory, byMallory, approved);
      await shows(tab, bo, byBo, true);
      await ask(tab);
      await loads(BY_BO);
    }
    await saves(bo, byMallory, true);
    await shows(tab, bo, byMallory, true);
    await ask(tab);
    await loads(BY_MALLORY);
  });

  test('not under a new owner until it is ticked again, and as before once the first owner is back', async () => {
    const tab = await opens('alice');
    await tick(tab);
    const chat = await ask(tab);
    await loads(BY_BO);
    const last = await ask(tab);
    await handOver(bo, mallory);
    await loads();
    await saves(mallory, byMallory, true);
    await shows(tab, mallory, byMallory, false);
    for (const started of [chat, last]) {
      await goOn(tab, started);
      await loads();
    }
    await ask(tab);
    await loads();

    await handOver(mallory, bo);
    await saves(bo, byBo, true);
    await shows(tab, bo, byBo, true);
    for (const started of [chat, last]) {
      await goOn(tab, started);
      await loads(BY_BO);
    }
    await ask(tab);
    await loads(BY_BO);

    await handOver(bo, mallory);
    await saves(mallory, byMallory, true);
    await shows(tab, mallory, byMallory, false);
    await tick(tab);
    await shows(tab, mallory, byMallory, true);
    await ask(tab);
    await loads(BY_MALLORY);
    await goOn(tab, chat);
    await loads();
  });

  test('not for a tick or a question that names no approver, as from an older page', async () => {
    const tab = await opens('alice');
    await tick(tab);
    await tab.sendContent(directChat(tab), { text: 'Write it', prompt: { kind: 'prompt', sentAt: Date.now(), project: reportTeam, skills: [section] } }, false);
    await loads();
    await tab.sendContent(directChat(tab), { text: 'Use the skill report', use: { team: reportTeam, skill: section, on: true } }, false);
    await sent(tab);
    await shows(tab, bo, byBo, false);
    await ask(tab);
    await loads();
  });

  test('not for a question that names no approver when its team names no owner', async (t) => {
    const { client, teamContext } = plugin as unknown as { client: AgentClient; teamContext(conversation: object, loads: true): Promise<{ dirs: { team?: string } }> };
    const team: Partial<ProjectDTO> = client.projects.find((p) => p.id === reportTeam)!;
    t.mock.method(client, 'library', async () => [{ id: section, newest: byBo, by: bo.id, approved: byBo }]);
    const loaded = async (approver?: number) => !!(await teamContext.call(plugin, { project: reportTeam, skills: [section], approver, session: crypto.randomUUID() }, true)).dirs.team;
    team.ownerId = bo.id;
    assert.deepEqual([await loaded(bo.id), await loaded()], [true, false]);
    delete team.ownerId;
    assert.deepEqual([await loaded(bo.id), await loaded()], [false, false]);
  });

  test('not when its disk takes two of its files as one (K-449)', async (t) => {
    const { client, teamContext } = plugin as unknown as { client: AgentClient; teamContext(conversation: object, loads: true): Promise<{ dirs: { team?: string }; note: string }> };
    client.projects.find((p) => p.id === reportTeam)!.ownerId = bo.id;
    const skill = { path: 'SKILL.md', data: Buffer.from('Read this.') };
    t.mock.method(client, 'library', async () => [{ id: section, newest: byBo, by: bo.id, approved: byBo }]);
    const held = t.mock.method(client, 'entryFiles', async () => [skill, { ...skill, data: Buffer.from('Run that.') }]);
    const session = crypto.randomUUID();
    const load = () => teamContext.call(plugin, { project: reportTeam, skills: [section], approver: bo.id, session }, true);
    const refused = await load();
    assert.equal(refused.dirs.team, undefined);
    assert.match(refused.note, /did not load: report\./);
    await assert.rejects(fs.stat(path.join(home, 'agent', 'context', session, 'team', 'skills', 'report')), { code: 'ENOENT' }, 'no half of it stays');
    const folder = { bundle: { id: 'notes' }, name: 'notes', files: [{ path: 'README.md' }, { path: 'readme.md' }] };
    t.mock.method(client, 'library', async () => [{ id: 'notes', newest: folder }]);
    assert.doesNotMatch((await load()).note, /did not load/, 'a folder that is no skill still loads');
    t.mock.method(client, 'library', async () => [{ id: section, newest: byBo, by: bo.id, approved: byBo }]);
    held.mock.mockImplementation(async () => [skill]);
    assert.equal(await fs.readFile(path.join((await load()).dirs.team!, 'skills', 'report', 'SKILL.md'), 'utf8'), 'Read this.');
  });
});
