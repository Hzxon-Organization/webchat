import { local } from './fakeBrowser.ts';
import { rows } from './fakeDisk.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import { registerHooks } from 'node:module';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { LocalBench } from '../agent/bench.ts';
import type { Harness } from '../agent/harness.ts';
import { Plugin } from '../agent/plugin.ts';
import { freeLock } from '../agent/pluginFiles.ts';
import type { WebChatApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import type { LibraryItem } from '../shared/context.ts';
import { encryptFile, fromBase64Url, newPairingCode, randomBytes, UNHASHED_FILES_UNTIL } from '../shared/e2ee.ts';
import type { FileDTO } from '../shared/types.ts';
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
  for (const end = performance.now() + 5000; !(await done()); await new Promise((resolve) => setTimeout(resolve, 5))) assert.ok(performance.now() < end, 'It never came.');
};

let app: WebChatApp;
let server: http.Server;
let home: string;
let plugin: Plugin;
let team = 0;
const chats: Array<[where: string, id: number]> = [];
const tabs: Array<{ sessionExpired: () => Promise<unknown> }> = [];
let opened = 0;

const fake: Harness = {
  name: 'Fake',
  asks: false,
  refusal: async () => undefined,
  offers: () => ({ knobs: ['own'], team: true }),
  found: async () => ({ path: '/bin/fake' }),
  apply: async () => undefined,
  async turn({ context, message }) {
    const got = [...message.matchAll(/^- (.*attachments.*)$/gm)].map(([, file]) => file!);
    if (context?.team) got.push(path.join(context.team, 'skills', 'report', 'SKILL.md'));
    if (context?.files) got.push(path.join(context.files, 'rubric.md'));
    const texts = await Promise.all(got.map((file) => fs.readFile(file, 'latin1')));
    return { reply: [...texts, ...(message.match(/did not load: .*/) ?? [])].join('\n') || 'Nothing.' };
  },
};

async function newDevice() {
  for (const tab of tabs.splice(0)) await tab.sessionExpired();
  for (const map of [rows, local, cookies]) map.clear();
}

async function openTab() {
  const name = ++opened;
  const [core, members, agent, docs, files, context, account, { store }] = await Promise.all(
    ['chat/core', 'chat/members', 'chat/agent', 'docs', 'files', 'context', 'e2ee/account', 'store'].map((file) => import(`../client/src/${file}.ts?tab=${name}`)),
  );
  const tab = {
    ...core, ...members, ...agent, ...docs, ...files, ...context, account, store,
    launch: async () => assert.deepEqual(await core.startChat(noop), { status: 'ready' }),
    async hears(done: () => unknown) {
      await until(async () => (await core.syncNow(), done()));
    },
    sent: () => tab.hears(() => Object.keys(store.get().pending).length === 0),
    library: () => context.libraryDoc(store.get().docs, store.get().conversations, team),
    entry: async (name: string): Promise<LibraryItem> => (await context.loadLibrary(tab.library())).find((i: LibraryItem) => i.newest.name === name),
  };
  tabs.push(tab);
  return tab;
}
type Tab = Awaited<ReturnType<typeof openTab>>;

async function pageOf(name: string) {
  await newDevice();
  const tab = await openTab();
  await tab.account.signIn(name, PASSWORD);
  await tab.launch();
  return tab;
}

const bytesOf = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const PHOTO = '\xff\xd8\xff\xe0 the whiteboard';
const PDF = '%PDF-1.7 the draft';
const OTHER_PDF = '%PDF-1.7 not that!';
const REFUSED = 'Message rejected: file decryption failed';

async function overwrite({ id, key }: { id: string; key: string }, text: string) {
  const iv = randomBytes(12);
  const secret = await crypto.subtle.importKey('raw', fromBase64Url(key), 'AES-GCM', false, ['encrypt']);
  await fs.writeFile(path.join(home, 'files', id), Buffer.concat([iv, Buffer.from(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, secret, bytesOf(text)))]));
}

const withoutHash = <T extends { hash?: string }>({ hash: _, ...rest }: T) => rest;
const pdf = (tab: Tab) => tab.prepareFile(new File([PDF], 'draft.pdf'));

async function filesIn(tab: Tab, chat: number, count: number): Promise<FileDTO[]> {
  await tab.loadChat(chat);
  const files = () => (tab.store.get().messages[chat] ?? []).flatMap((m: { file: FileDTO | null }) => m.file ?? []);
  await tab.hears(() => files().length >= count);
  return files().slice(-count);
}
const shown = (tab: Tab, file: FileDTO): Promise<string> =>
  tab.openFile(file).then(async (url: string) => Buffer.from(await (await realFetch(url)).arrayBuffer()).toString('latin1'), (error: Error) => error.message);

async function answerTo(page: Tab, ask: () => Promise<string>): Promise<string> {
  const chat: number = await page.startDirectChat(plugin.client!.id);
  const question = await ask();
  await page.sent();
  for (const message of await plugin.client!.sync()) await plugin.handle(message);
  const answer = () => page.store.get().messages[chat].find((m: { prompt?: { kind: string; to?: string } }) => m.prompt?.to === question && ['answer', 'failed'].includes(m.prompt.kind));
  await page.hears(answer);
  return answer().text;
}
const askWith = (page: Tab, files: FileDTO[]) =>
  answerTo(page, async () => {
    const id = crypto.randomUUID();
    await page.sendContent(await page.startDirectChat(plugin.client!.id), { text: 'What is in it?', prompt: { kind: 'prompt', sentAt: Date.now(), files } }, false, id);
    return id;
  });
const askTeam = (page: Tab) => answerTo(page, () => page.askAgent(plugin.client!.id, team, undefined, 'Write the report'));

before(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-files-'));
  const config = loadConfig({ PGLITE_DIR: ':memory:', INVITE_CODE: 'friends-only', GITHUB_POLL_SECONDS: '0', FILES_DIR: path.join(home, 'files') });
  app = await createTestApp({ ...config, logger: { info() {}, warn() {}, error() {} } });
  server = http.createServer(app.app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let alice = 0;
  for (const username of ['alice', 'bob']) {
    await newDevice();
    const tab = await openTab();
    await tab.account.register({ username, displayName: username, password: PASSWORD, inviteCode: 'friends-only' });
    await tab.launch();
    alice ||= tab.store.get().me.id;
  }
  const bosPage = await pageOf('bob');
  await bosPage.hears(() => bosPage.store.get().users[alice]);
  chats.push(['a direct chat', await bosPage.startDirectChat(alice)], ['a group', await bosPage.startGroupChat('Friends', [alice])], ['a channel', await bosPage.createProject('Report', [alice])]);
  team = bosPage.store.get().conversations[chats[2]![1]].projectId;

  const page = await pageOf('alice');
  const code = newPairingCode();
  const dataDir = path.join(home, 'agent');
  plugin = new Plugin({ code: `${base}#${code}`, dataDir, cloneRoot: dataDir, bench: new LocalBench([fake], undefined, dataDir) });
  const starting = plugin.start();
  let pairing: Awaited<ReturnType<Tab['pairingKeys']>>;
  await until(async () => (pairing = await page.pairingKeys(code)));
  await page.connectAgent(code, pairing.keys, 'Laptop', [team]);
  assert.equal(await starting, true);
});
after(async () => {
  await newDevice();
  freeLock(path.join(home, 'agent', 'watch.lock'));
  server.closeAllConnections();
  server.close();
  await app.close();
  await fs.rm(home, { recursive: true, force: true });
});
beforeEach(() => app.sql.query('DELETE FROM webchat.rate_limits'));

test('a photo, a PDF and a text file open in every kind of chat, and only as their sender signed them (D-354)', async () => {
  const bosPage = await pageOf('bob');
  const photo = { blob: new Blob([bytesOf(PHOTO)]), file: { id: '', key: '', name: 'board.jpg', type: 'image/jpeg', size: PHOTO.length } };
  const files = [photo, await pdf(bosPage), await bosPage.prepareFile(new File(['Friday at 9'], 'notes.txt'))];
  for (const [, chat] of chats) for (const file of files) await bosPage.sendFile(chat, file, false, null);
  await bosPage.sent();

  const page = await pageOf('alice');
  for (const [where, chat] of chats) {
    const sent = await filesIn(page, chat, 3);
    assert.deepEqual(await Promise.all(sent.map((file) => shown(page, file))), [PHOTO, PDF, 'Friday at 9'], where);
  }
  const again = await pageOf('alice');
  for (const [where, chat] of chats) {
    const [, draft] = await filesIn(again, chat, 3);
    await overwrite(draft!, OTHER_PDF);
    assert.equal(await shown(again, draft!), REFUSED, where);
  }
});

test('each message checks the file it names, also when another message named the same one (D-354)', async () => {
  const [, chat] = chats[1]!;
  const bosPage = await pageOf('bob');
  await bosPage.sendFile(chat, await pdf(bosPage), false, null);
  await bosPage.sent();
  const page = await pageOf('alice');
  const [draft] = await filesIn(page, chat, 1);
  await overwrite(draft!, OTHER_PDF);
  const { hash } = await encryptFile(bytesOf(OTHER_PDF));
  assert.equal(await shown(page, { ...draft!, hash }), OTHER_PDF);
  assert.equal(await shown(page, draft!), REFUSED);
});

for (const [when, day, opens] of [['opens before the end date', UNHASHED_FILES_UNTIL - 1, true], ['no longer opens from the end date', UNHASHED_FILES_UNTIL, false]] as const) {
  test(`a file that was signed without a hash ${when}, on the page and in the agent (D-354)`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: day });
    const [, chat] = chats[2]!;
    const bosPage = await pageOf('bob');
    const [sealed] = await bosPage.uploadAll(chat, [await pdf(bosPage)]);
    await bosPage.sendContent(chat, { text: 'draft.pdf', file: withoutHash(sealed) }, false);
    await bosPage.sent();

    const page = await pageOf('alice');
    const [draft] = await filesIn(page, chat, 1);
    assert.equal(draft!.hash, undefined);
    assert.equal(await shown(page, draft!), opens ? PDF : REFUSED);

    const files = await page.uploadAll(await page.startDirectChat(plugin.client!.id), [await pdf(page)]);
    assert.equal(await askWith(page, files), PDF, 'with its hash it opens on any day');
    assert.equal(await askWith(page, files.map(withoutHash)), opens ? PDF : `I could not answer. ${REFUSED}`);
  });
}

test("a question's attachments reach the agent only as its owner signed them (D-354)", async () => {
  const page = await pageOf('alice');
  const attachments = [await pdf(page), await page.prepareFile(new File(['Friday at 9'], 'notes.txt'))];
  assert.equal(await answerTo(page, () => page.askAgent(plugin.client!.id, undefined, undefined, 'What is in them?', { attachments })), `${PDF}\nFriday at 9`);
  const files = await page.uploadAll(await page.startDirectChat(plugin.client!.id), attachments);
  await overwrite(files[0], OTHER_PDF);
  assert.equal(await askWith(page, files), `I could not answer. ${REFUSED}`);
});

const SKILL = '# Report: cite each source.';
const NEWER = '# Report: cite two sources.';
const OTHER = '# Report: cite no sources..';
const RUBRIC = 'Be brief.';
const skillFolder = (text: string) => [{ path: 'report/SKILL.md', file: new File([text], 'SKILL.md') }];

async function withLibrary() {
  const bosPage = await pageOf('bob');
  const have = async (name: string) => (bosPage.library() ? bosPage.entry(name) : undefined);
  await bosPage.addEntry(team, skillFolder(SKILL), await have('report'));
  await bosPage.addEntry(team, [{ path: 'rubric.md', file: new File([RUBRIC], 'rubric.md') }], await have('rubric.md'));
  const page = await pageOf('alice');
  await page.hears(() => page.library());
  await page.loadRest(await page.startDirectChat(plugin.client!.id));
  await page.noteUse(plugin.client!.id, team, (await page.entry('report')).id, true, 'Use the skill report');
  return page;
}

test("a team's skill and its plain file load only as they were signed (D-354)", async () => {
  const page = await withLibrary();
  assert.equal(await askTeam(page), `${SKILL}\n${RUBRIC}`);
  await overwrite((await page.entry('report')).approved!.bundle, OTHER);
  assert.equal(await askTeam(page), `${RUBRIC}\ndid not load: report.`);
  await overwrite((await page.entry('rubric.md')).newest.bundle, 'Be long!!');
  assert.equal(await askTeam(page), 'did not load: rubric.md, report.');
});

test('a newer version of a skill loads once the owner approves it, and the old one until then (D-354)', async () => {
  const page = await withLibrary();
  await page.addEntry(team, skillFolder(NEWER), await page.entry('report'));
  assert.equal(await askTeam(page), `${SKILL}\n${RUBRIC}`, 'the change waits');
  const bosPage = await pageOf('bob');
  await bosPage.approve(bosPage.library(), await bosPage.entry('report'));
  const again = await pageOf('alice');
  await again.loadRest(await again.startDirectChat(plugin.client!.id));
  assert.equal(await askTeam(again), `${NEWER}\n${RUBRIC}`);
});

test("a team's skill or plain file that was signed without a hash never loads, whatever the day (D-354)", async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: UNHASHED_FILES_UNTIL - 1 });
  await withLibrary();
  const bosPage = await pageOf('bob');
  for (const name of ['report', 'rubric.md']) {
    const { id, newest } = await bosPage.entry(name);
    await bosPage.replaceSection(bosPage.library(), id, { text: name, entry: { ...newest, bundle: withoutHash(newest.bundle) } });
  }
  for (const day of [UNHASHED_FILES_UNTIL - 1, UNHASHED_FILES_UNTIL]) {
    t.mock.timers.setTime(day);
    const page = await pageOf('alice');
    await page.loadRest(await page.startDirectChat(plugin.client!.id));
    assert.equal((await page.entry('report')).approved?.bundle.hash, undefined);
    assert.equal(await askTeam(page), 'did not load: rubric.md, report.');
  }
});
