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
import type { WebChatApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import { cardText } from '../shared/board.ts';
import { newKeyId } from '../shared/e2ee.ts';
import type { DocRevisionDTO, FirstChatKeyInput } from '../shared/types.ts';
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
let bo: Person;
let mallory: Person;
const tabs: Array<{ sessionExpired: () => Promise<unknown> }> = [];
let opened = 0;

async function openTab() {
  const name = ++opened;
  const [core, members, docs, board, account, { keyring }, { actions, channelsOf, generalOf, store }] = await Promise.all(
    ['chat/core', 'chat/members', 'docs', 'board', 'e2ee/account', 'e2ee/keyring', 'store'].map((file) => import(`../client/src/${file}.ts?tab=${name}`)),
  );
  const tab = {
    name,
    ...core, ...members, ...docs, ...board, account, keyring, channelsOf, store, actions,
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
async function readBy(reader: Person, docId: string) {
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
  [bo, mallory] = await Promise.all([Person.signUp(base, 'bob', PASSWORD), Person.signUp(base, 'mallory', PASSWORD)]);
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

async function moveDocOnServer(projectId: number, tab: Tab, id: string) {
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
const addCard = (tab: Tab, id: string, kind: 'R' | 'D', title: string) =>
  tab.addCard(tab.doc(id), tab.newSectionId(), kind, (card: string) => cardText(card, title, tab.NEW_STATUS[kind], 'Why: it is due.'));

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
      await moveDocOnServer(other, tab, id);
      await sign(id);
      await refuses(id, () => tab.saveSection(tab.doc(id), section.id, { text: TYPED, pos: editing.pos }));
      await showsNothing(tab, id);

      await moveDocOnServer(team, tab, id);
      await tab.saveSection(tab.doc(id), section.id, { text: TYPED, pos: editing.pos });
      assert.equal(await tab.text(id, section.id), TYPED, 'with its team named again, it saves');
    });

    test(`a new section, open in the editor or added after${how}`, async () => {
      const { tab, id } = await withDoc();
      const open = await tab.openNew(id);
      await moveDocOnServer(other, tab, id);
      await sign(id);
      const next = await tab.openNew(id);
      await refuses(id, ...[open, next].map((editing) => () => tab.saveSection(tab.doc(id), editing.id, { text: TYPED, pos: editing.pos })));
    });

    test(`an earlier version that is brought back${how}`, async () => {
      const { tab, id, section } = await withDoc();
      await tab.replaceSection(tab.doc(id), section.id, { text: 'Nothing here.', pos: 1 });
      const [, first] = await tab.sectionHistory(tab.doc(id), section.id);
      assert.equal(first.content.text, SECRET);
      await moveDocOnServer(other, tab, id);
      await sign(id);
      await refuses(id, () => tab.restoreSection(tab.doc(id), section, first.content.text));
    });

    test(`a card that a form adds, and one that moves${how}`, async () => {
      for (const [column, kind] of BOARDS) {
        const tab = await signedIn();
        const { id } = await tab.createBoard(team, column);
        await tab.hears(() => tab.doc(id));
        await addCard(tab, id, kind, SECRET);
        const [card] = await tab.boardCards(tab.doc(id));
        await moveDocOnServer(other, tab, id);
        await sign(id);
        await refuses(id, () => addCard(tab, id, kind, SECRET), () => tab.replaceSection(tab.doc(id), card.id, { text: card.text, pos: card.pos, removed: true }));
        await tab.deleteDoc(id);
        await tab.sessionExpired();
      }
    });

    test(`its name${how}`, async () => {
      const { tab, id } = await withDoc();
      await moveDocOnServer(other, tab, id);
      await sign(id);
      await refuses(id, () => tab.replaceSection(tab.doc(id), 'title', { text: SECRET }));
    });

    test(`what this device kept as a draft, after a reload, in a second tab and after a sign-out${how}`, async () => {
      const { tab, id, section } = await withDoc();
      const second = await openTab();
      await second.launch();
      tab.saveDraft(tab.draftName(id, section.id), TYPED);
      await until(() => rows.has(`draft:${tab.draftName(id, section.id)}`));
      await moveDocOnServer(other, tab, id);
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
    await moveDocOnServer(other, tab, id);
    await tab.signOut();
    rows.clear();
    const fresh = await signedIn();
    await showsNothing(fresh, id);
    const editing = await fresh.openNew(id);
    await refuses(id, () => fresh.saveSection(fresh.doc(id), editing.id, { text: TYPED, pos: 2 }));
    await fresh.stopEditing(editing.session);

    await moveDocOnServer(team, fresh, id);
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
    const made = addCard(tab, id, 'D', SECRET);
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

  test("cards on both boards: two new ones, a change and an earlier version", async () => {
    const { tab } = await withDoc();
    for (const [column, kind] of BOARDS) {
      const { id } = await tab.createBoard(team, column);
      await tab.hears(() => tab.doc(id));
      await addCard(tab, id, kind, 'First');
      assert.equal((await addCard(tab, id, kind, 'Slides')).id, `${kind}-2`);
      const [card] = await tab.boardCards(tab.doc(id));
      await tab.replaceSection(tab.doc(id), card.id, { text: card.text.replace('First', 'First, again'), pos: card.pos });
      await tab.restoreSection(tab.doc(id), card, card.text);
      assert.deepEqual((await tab.boardCards(tab.doc(id))).map((c: { title: string }) => c.title), ['First', 'Slides']);
    }
  });
});

const chatOf = async (docId: string) => (await app.sql.query<{ conversation_id: number }>('SELECT conversation_id FROM webchat.docs WHERE id = $1', [docId]))[0]!.conversation_id;

async function writeAll(tab: Tab, project: number) {
  const ids: string[] = [await tab.createDoc(project, 'Demo day', [SECRET])];
  for (const [column, kind] of BOARDS) {
    const { id } = await tab.createBoard(project, column);
    await addCard(tab, id, kind, SECRET);
    ids.push(id);
  }
  return ids;
}

async function newTeam(tab: Tab, memberIds = [bo.id]) {
  const first: number = await tab.createProject('New team', memberIds);
  return { first, project: tab.store.get().conversations[first].projectId as number };
}

async function addMalloryAndChannelOnServer(project: number, { conversationId, keyId, wrappedKeys }: FirstChatKeyInput) {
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

describe("A team's docs and boards stay in its first channel, in shared/keyring.ts", () => {
  for (const place of ['below', 'above']) {
    test(`with a channel listed later, whose id is ${place} it, and docs in that one`, async () => {
      const tab = await signedIn();
      const everyone = [tab.store.get().me.id, bo.id, mallory.id];
      await mallory.sync();
      const keyBefore = await mallory.newChatKey(everyone);
      const { first, project } = await newTeam(tab);
      await bo.sync();
      const key = place === 'below' ? keyBefore : await mallory.newChatKey(everyone);
      await addMalloryAndChannelOnServer(project, key);
      await mallory.sync();
      const theirs = await Promise.all(
        [{ board: 'roadmap' as const }, { board: 'decisions' as const }].map(async (mark) => {
          const doc = { id: newKeyId(), conversationId: key.conversationId };
          await mallory.request('POST', '/docs', { ...doc, revisions: [{ section: 'title', envelope: await mallory.sealDoc(doc, 'title', { text: 'Notes', ...mark }) }] });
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
        assert.deepEqual(await Promise.all(ids.map((id) => readBy(mallory, id))), [[], [], []]);
        assert.equal((await readBy(bo, ids[0]!)).at(-1), SECRET);
        assert.deepEqual(theirs.map((id) => [page.doc(id).name, page.doc(id).board]), theirs.map(() => ['Notes', undefined]), 'they show as docs');
        await app.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'docs:%'");
      }
    });
  }

  test('also while a list leaves it out', async () => {
    const tab = await signedIn();
    await mallory.sync();
    const key = await mallory.newChatKey([tab.store.get().me.id, bo.id, mallory.id]);
    const { first, project } = await newTeam(tab);
    await addMalloryAndChannelOnServer(project, key);
    const seat = [first, tab.store.get().me.id];
    await app.sql.query('DELETE FROM webchat.members WHERE conversation_id = $1 AND user_id = $2', seat);
    await tab.hears(() => tab.store.get().conversations[key.conversationId] && !tab.store.get().conversations[first]);
    await assert.rejects(tab.createDoc(project, 'Demo day', [SECRET]), /Team not found/);
    await app.sql.query('INSERT INTO webchat.members (conversation_id, user_id, joined_at) VALUES ($1, $2, 1)', seat);
    await tab.hears(() => tab.store.get().conversations[first]);
    assert.equal(await chatOf(await tab.createDoc(project, 'Demo day', [SECRET])), first);
  });

  test('only the sealed title of a doc marks it as a board', async () => {
    const { tab, id } = await withDoc();
    const general = tab.store.get().conversations[tab.general(team)];
    for (const chat of [general, { ...general, general: false }]) {
      const [doc] = await tab.openDocs([{ ...tab.doc(id), board: 'roadmap', context: true }], [chat], tab.currentLookup());
      assert.deepEqual([doc.name, doc.board, doc.context], ['Demo day', undefined, undefined]);
    }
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

describe('Everyday docs and boards go to #general', () => {
  test('in a team with several channels, one of them reserved before and made after another, and on a new device', async () => {
    const tab = await signedIn();
    const { first, project } = await newTeam(tab);
    await bo.sync();
    const key = await bo.newChatKey([tab.store.get().me.id, bo.id]);
    const slides = await tab.createChannel(project, 'slides');
    await bo.request('POST', `/projects/${project}/channels`, { name: 'design', key });
    await tab.hears(() => tab.store.get().conversations[key.conversationId]);
    assert.ok(first < key.conversationId && key.conversationId < slides);
    const ids = await writeAll(tab, project);
    rows.clear();
    const fresh = await signedIn('alice', project);
    await fresh.hears(() => ids.every((id) => fresh.doc(id)));
    assert.deepEqual(await writeAll(fresh, project).then((all) => all.slice(1)), ids.slice(1), 'the boards are found again');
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
