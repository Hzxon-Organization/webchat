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
import type { WebChatApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import { encryptFile, fromBase64Url, randomBytes, UNHASHED_FILES_UNTIL } from '../shared/e2ee.ts';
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
const chats: Array<[where: string, id: number]> = [];
const tabs: Array<{ sessionExpired: () => Promise<unknown> }> = [];
let opened = 0;

async function newDevice() {
  for (const tab of tabs.splice(0)) await tab.sessionExpired();
  for (const map of [rows, local, cookies]) map.clear();
}

async function openTab() {
  const name = ++opened;
  const [core, members, docs, files, account, { store }] = await Promise.all(
    ['chat/core', 'chat/members', 'docs', 'files', 'e2ee/account', 'store'].map((file) => import(`../client/src/${file}.ts?tab=${name}`)),
  );
  const tab = {
    ...core, ...members, ...docs, ...files, account, store,
    launch: async () => assert.deepEqual(await core.startChat(noop), { status: 'ready' }),
    async hears(done: () => unknown) {
      await until(async () => (await core.syncNow(), done()));
    },
    sent: () => tab.hears(() => Object.keys(store.get().pending).length === 0),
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
});
after(async () => {
  await newDevice();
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
  test(`a file that was signed without a hash ${when}, on the page (D-354)`, async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: day });
    const [, chat] = chats[2]!;
    const bosPage = await pageOf('bob');
    await bosPage.sendFile(chat, await pdf(bosPage), false, null);
    await bosPage.sent();
    const [sealed] = await filesIn(bosPage, chat, 1);
    await bosPage.sendContent(chat, { text: 'draft.pdf', file: withoutHash(sealed!) }, false);
    await bosPage.sent();

    const page = await pageOf('alice');
    const [draft] = await filesIn(page, chat, 1);
    assert.equal(draft!.hash, undefined);
    assert.equal(await shown(page, draft!), opens ? PDF : REFUSED);
  });
}
