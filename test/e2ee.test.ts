import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import {
  chatKeyId,
  createIdentity,
  decryptContent,
  decryptDoc,
  decryptFile,
  decryptMessage,
  deriveAccountSecrets,
  encryptDoc,
  encryptFile,
  encryptMessage,
  fromBase64Url,
  importChatKey,
  importIdentity,
  keyFingerprint,
  linkChatKey,
  newChatKeyBytes,
  newKeyId,
  openChatKeyBytes,
  openIdentity,
  openKeyLink,
  openPicks,
  openReplaces,
  padContent,
  permitHash,
  PAD_MIN_BYTES,
  newPairingCode,
  safetyCode,
  sealIdentity,
  sealPicks,
  sealReplaces,
  sameMark,
  TamperedMessageError,
  toBase64Url,
  unpadContent,
  UNHASHED_FILES_UNTIL,
  unwrapChatKey,
  wrapChatKey,
  WrongPasswordError,
  type Identity,
  type DocContent,
  type DocMeta,
  type IdentitySecrets,
  type MessageContent,
  type MessageMeta,
} from '../shared/e2ee.ts';
import { oldKeyCopy } from './oldKeyCopy.ts';
import { fileTypeOf, LIMITS, previewOf, type PullCardDTO, type RunDTO } from '../shared/types.ts';

const FAST = 1000;

describe('end-to-end encryption', () => {
  let aliceSecrets: IdentitySecrets;
  let alice: { id: number; identity: Identity };
  let bob: { id: number; identity: Identity };
  let carol: { id: number; identity: Identity };

  before(async () => {
    aliceSecrets = await createIdentity();
    alice = { id: 1, identity: await importIdentity(aliceSecrets) };
    bob = { id: 2, identity: await importIdentity(await createIdentity()) };
    carol = { id: 3, identity: await importIdentity(await createIdentity()) };
  });

  test('base64url round-trips every byte value', () => {
    const bytes = new Uint8Array(256).map((_, i) => i);
    assert.deepEqual(fromBase64Url(toBase64Url(bytes)), bytes);
    assert.doesNotMatch(toBase64Url(bytes), /[+/=]/);
  });

  test('the password gives a stable login key that reveals nothing about the backup key', async () => {
    const one = await deriveAccountSecrets('correct horse', 'Alice', 'salt-1', FAST);
    const again = await deriveAccountSecrets('correct horse', ' alice ', 'salt-1', FAST);
    const otherPassword = await deriveAccountSecrets('correct horsf', 'alice', 'salt-1', FAST);
    const otherSite = await deriveAccountSecrets('correct horse', 'alice', 'salt-2', FAST);
    assert.equal(one.authKey, again.authKey, 'usernames are case- and space-insensitive');
    assert.notEqual(one.authKey, otherPassword.authKey);
    assert.notEqual(one.authKey, otherSite.authKey);
    assert.match(one.authKey, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(one.backupKey.extractable, false);
  });

  test('the real PBKDF2 round count runs', async () => {
    const started = performance.now();
    const secrets = await deriveAccountSecrets('correct horse', 'alice', 'salt-1');
    assert.equal(secrets.authKey, 'Ryc2-FdgTubxwhimpqOfhvJ7Z9EB_SfuOl93wScBzBE', 'a changed login key locks out every account');
    console.log(`600k PBKDF2 rounds took ${(performance.now() - started).toFixed(0)} ms`);
  });

  test('a sealed backup opens only with the right password', async () => {
    const right = await deriveAccountSecrets('correct horse', 'alice', 'salt-1', FAST);
    const wrong = await deriveAccountSecrets('wrong horse', 'alice', 'salt-1', FAST);
    const backup = await sealIdentity(aliceSecrets, right.backupKey);
    assert.deepEqual(await openIdentity(backup, right.backupKey), aliceSecrets);
    await assert.rejects(openIdentity(backup, wrong.backupKey), WrongPasswordError);
  });

  test('importing rejects public keys that do not belong to the private keys', async () => {
    const other = await createIdentity();
    await assert.rejects(importIdentity({ ...aliceSecrets, publicKeys: { ...aliceSecrets.publicKeys, dh: other.publicKeys.dh } }));
    await assert.rejects(importIdentity({ ...aliceSecrets, publicKeys: { ...aliceSecrets.publicKeys, sign: other.publicKeys.sign } }));
    assert.equal(alice.identity.dhPrivate.extractable, false);
    assert.equal(alice.identity.signPrivate.extractable, false);
  });

  test('a wrapped chat key opens only for its member, from its real creator, under its key id', async () => {
    const raw = newChatKeyBytes();
    const keyId = newKeyId();
    const forBob = await wrapChatKey(raw, alice, { id: bob.id, dh: bob.identity.publicKeys.dh }, keyId, 7);
    const aliceAsWrapper = { id: alice.id, dh: alice.identity.publicKeys.dh };

    const bobKey = await unwrapChatKey(forBob, bob, aliceAsWrapper, keyId, 7);
    const meta: MessageMeta = { conversationId: 7, senderId: alice.id, urgent: false, clientId: 'c1' };
    const envelope = await encryptMessage(await importChatKey(raw), keyId, alice.identity.signPrivate, meta, 'hi');
    assert.equal(await decryptMessage(bobKey, alice.identity.publicKeys.sign, meta, envelope), 'hi');

    await assert.rejects(unwrapChatKey(forBob, carol, aliceAsWrapper, keyId, 7), 'another member cannot open it');
    await assert.rejects(
      unwrapChatKey(forBob, bob, { id: carol.id, dh: carol.identity.publicKeys.dh }, keyId, 7),
      'a different claimed creator fails',
    );
    await assert.rejects(unwrapChatKey(forBob, bob, aliceAsWrapper, newKeyId(), 7), 'a different key id fails');
  });

  test('a wrapped chat key opens only in the chat it names, so the server cannot move it to another (K-43)', async () => {
    const raw = newChatKeyBytes();
    const keyId = newKeyId();
    const aliceAsWrapper = { id: alice.id, dh: alice.identity.publicKeys.dh };
    const forBob = await wrapChatKey(raw, alice, { id: bob.id, dh: bob.identity.publicKeys.dh }, keyId, 7);
    assert.deepEqual(await openChatKeyBytes(forBob, bob, aliceAsWrapper, keyId, 7), { raw, namesChat: true });
    await assert.rejects(openChatKeyBytes(forBob, bob, aliceAsWrapper, keyId, 8), 'another chat fails');
  });

  test('a chat key wrapped before wraps named their chat still opens', async () => {
    const raw = newChatKeyBytes();
    const keyId = newKeyId();
    const old = await oldKeyCopy(raw, alice, { id: bob.id, dh: bob.identity.publicKeys.dh }, keyId);
    assert.deepEqual(await openChatKeyBytes(old, bob, { id: alice.id, dh: alice.identity.publicKeys.dh }, keyId, 7), { raw, namesChat: false });
  });

  test('a member can share a chat key with a newcomer, who opens it only from that member', async () => {
    const raw = newChatKeyBytes();
    const keyId = newKeyId();
    const forBob = await wrapChatKey(raw, alice, { id: bob.id, dh: bob.identity.publicKeys.dh }, keyId, 9);
    const { raw: bobsCopy } = await openChatKeyBytes(forBob, bob, { id: alice.id, dh: alice.identity.publicKeys.dh }, keyId, 9);
    assert.deepEqual(bobsCopy, raw);

    const forCarol = await wrapChatKey(bobsCopy, bob, { id: carol.id, dh: carol.identity.publicKeys.dh }, keyId, 9);
    const meta: MessageMeta = { conversationId: 9, senderId: alice.id, urgent: false, clientId: 'old' };
    const history = await encryptMessage(await importChatKey(raw), keyId, alice.identity.signPrivate, meta, 'from before Carol joined');
    const carolKey = await unwrapChatKey(forCarol, carol, { id: bob.id, dh: bob.identity.publicKeys.dh }, keyId, 9);
    assert.equal(await decryptMessage(carolKey, alice.identity.publicKeys.sign, meta, history), 'from before Carol joined');
    await assert.rejects(
      unwrapChatKey(forCarol, carol, { id: alice.id, dh: alice.identity.publicKeys.dh }, keyId, 9),
      'the copy names Bob as its wrapper, not Alice',
    );
  });

  test('a new chat key carries the old one, which opens only with the new key, in its own chat and place', async () => {
    const oldRaw = newChatKeyBytes();
    const oldId = newKeyId();
    const meta: MessageMeta = { conversationId: 5, senderId: alice.id, urgent: false, clientId: 'before' };
    const before = await encryptMessage(await importChatKey(oldRaw), oldId, alice.identity.signPrivate, meta, 'sent before Carol left');

    const newKey = await importChatKey(newChatKeyBytes());
    const newId = newKeyId();
    const link = await linkChatKey(newKey, newId, 5, oldRaw, oldId);
    const opened = await openKeyLink(newKey, newId, 5, link, oldId);
    assert.equal(await decryptMessage(opened, alice.identity.publicKeys.sign, meta, before), 'sent before Carol left');
    assert.equal(opened.extractable, false);

    await assert.rejects(openKeyLink(await importChatKey(oldRaw), newId, 5, link, oldId), 'the old key cannot open it');
    await assert.rejects(openKeyLink(newKey, newId, 6, link, oldId), 'it belongs to one chat');
    await assert.rejects(openKeyLink(newKey, newKeyId(), 5, link, oldId), 'it belongs to the key that replaced it');
    await assert.rejects(openKeyLink(newKey, newId, 5, link, newKeyId()), 'it names the key it holds');
  });

  test('replies and reactions travel inside the envelope, and the kind is signed', async () => {
    const key = await importChatKey(newChatKeyBytes());
    const keyId = newKeyId();
    const meta: MessageMeta = { conversationId: 4, senderId: alice.id, urgent: false, clientId: 'r1', kind: 'reaction' };
    const content = { text: '', reaction: { messageId: 12, emoji: '👍', senderId: bob.id, clientId: 'b7' } };
    const envelope = await encryptMessage(key, keyId, alice.identity.signPrivate, meta, content);
    assert.deepEqual(await decryptContent(key, alice.identity.publicKeys.sign, meta, envelope), content);
    await assert.rejects(decryptContent(key, alice.identity.publicKeys.sign, { ...meta, kind: 'message' }, envelope), /bad signature/);

    const dismissal = { text: 'Dismissed the proposal Bug.', dismissed: { to: 'p1' } };
    const plainMeta = { ...meta, kind: undefined };
    assert.deepEqual(await decryptContent(key, alice.identity.publicKeys.sign, plainMeta, await encryptMessage(key, keyId, alice.identity.signPrivate, plainMeta, dismissal)), dismissal);
    const unsettle = { text: 'Unsettled Bug.', dismissed: { to: 'p1', undo: true as const } };
    assert.deepEqual(await decryptContent(key, alice.identity.publicKeys.sign, plainMeta, await encryptMessage(key, keyId, alice.identity.signPrivate, plainMeta, unsettle)), unsettle);
    const link = { text: 'Connect notes to Techno', link: { workspace: '0123456789abcdef', team: 3, on: true } };
    assert.deepEqual(await decryptContent(key, alice.identity.publicKeys.sign, plainMeta, await encryptMessage(key, keyId, alice.identity.signPrivate, plainMeta, link)), link);
    const use = { text: 'Use the skill report of Techno', use: { team: 3, skill: 'abcdefghijk', on: true } };
    assert.deepEqual(await decryptContent(key, alice.identity.publicKeys.sign, plainMeta, await encryptMessage(key, keyId, alice.identity.signPrivate, plainMeta, use)), use);
    const bad = { ...link, link: { ...link.link, workspace: '../x' } };
    assert.equal((await decryptContent(key, alice.identity.publicKeys.sign, plainMeta, await encryptMessage(key, keyId, alice.identity.signPrivate, plainMeta, bad))).link, undefined);
    const png = { id: 'AAAAAAAAAAAAAAAAAAAAAA', key: 'A'.repeat(43), name: 'shot.png', type: 'image/png', size: 4 };
    const asked = { text: 'What is this?', prompt: { kind: 'prompt' as const, sentAt: 1, files: [png, { ...png, name: 'x.exe', type: 'application/x-msdownload' }] } };
    const openedAsk = await decryptContent(key, alice.identity.publicKeys.sign, plainMeta, await encryptMessage(key, keyId, alice.identity.signPrivate, plainMeta, asked));
    assert.deepEqual(openedAsk.prompt, { kind: 'prompt', sentAt: 1, files: [png] });

    const reply = { text: 'Yes', replyTo: { id: 12, senderId: bob.id, text: 'x'.repeat(500) } };
    const plain = { ...meta, kind: undefined };
    const opened = await decryptContent(key, alice.identity.publicKeys.sign, plain, await encryptMessage(key, keyId, alice.identity.signPrivate, plain, reply));
    assert.equal(opened.replyTo!.text.length, 160, 'a quote is cut to its limit');
  });

  test("a mark keeps each well-formed field, and a mark with none is dropped (R-31)", async () => {
    const key = await importChatKey(newChatKeyBytes());
    const keyId = newKeyId();
    const meta: MessageMeta = { conversationId: 4, senderId: alice.id, urgent: false, clientId: 'm1' };
    const open = async (mark: object) =>
      (await decryptContent(key, alice.identity.publicKeys.sign, meta, await encryptMessage(key, keyId, alice.identity.signPrivate, meta, { text: 'Marked.', mark: mark as { to: string } }))).mark;
    for (const field of [{ title: 'Login bug' }, { title: 'x'.repeat(120) }, { title: '' }, { pinned: true }, { pinned: false }, { until: 1_800_000_000_000 }, { until: 0 }]) {
      assert.deepEqual(await open({ to: 'p1', ...field }), { to: 'p1', ...field });
    }
    assert.deepEqual(await open({ to: 'p1', title: 'x'.repeat(121), pinned: true }), { to: 'p1', pinned: true }, 'a title that is too long');
    for (const until of [-1, 1.5, '5', null, 1e300]) assert.deepEqual(await open({ to: 'p1', until, pinned: true }), { to: 'p1', pinned: true }, `a bad time: ${until}`);
    for (const mark of [{ to: 'p1' }, { to: 'p1', title: 7, pinned: 'yes' }, { title: 'No chat' }]) assert.equal(await open(mark), undefined);
  });

  test("a chat's changes ask, its list and a patch keep each well-formed field (R-25)", async () => {
    const key = await importChatKey(newChatKeyBytes());
    const keyId = newKeyId();
    const meta: MessageMeta = { conversationId: 4, senderId: alice.id, urgent: false, clientId: 'm1' };
    const open = async (fields: object) =>
      decryptContent(key, alice.identity.publicKeys.sign, meta, await encryptMessage(key, keyId, alice.identity.signPrivate, meta, { text: 'Changes.', ...fields }));
    const longPath = 'x'.repeat(LIMITS.pathLength + 1);

    assert.deepEqual(await open({}), { text: 'Changes.' }, 'a message without the fields reads as before');

    for (const changes of [{ to: 'p1', sentAt: 1 }, { to: 'p1', file: 'src/a b.ts', sentAt: 1 }]) assert.deepEqual((await open({ changes })).changes, changes);
    for (const changes of [{ sentAt: 1 }, { to: 'p1' }, { to: 'p1', sentAt: 1, file: longPath }, { to: 'p1', sentAt: 1, file: 'a\nb' }, { to: 'p1', sentAt: 1, file: 'a\0b' }, { to: 'p1', sentAt: 1, file: '' }]) {
      assert.equal((await open({ changes })).changes, undefined, JSON.stringify(changes));
    }

    const list = { to: 'a1', branch: 'claude/x', base: 'main', files: [{ path: 'a.ts', added: 3, removed: 0 }, { path: 'logo.png' }], more: 2 };
    const readList = async (changeList: object) => (await open({ changeList })).changeList;
    assert.deepEqual(await readList(list), list);
    assert.deepEqual(await readList({ to: 'a1', branch: '', base: '', files: [] }), { to: 'a1', branch: '', base: '', files: [] });
    for (const bad of [{ to: undefined }, { branch: undefined }, { base: 1 }, { files: 'a.ts' }]) assert.equal(await readList({ ...list, ...bad }), undefined, JSON.stringify(bad));
    const badFiles = [null, { path: longPath }, { path: 'a\nb' }, { path: 'b', added: 1.5 }, { path: 'c', removed: -1 }, { path: 'd', added: '2' }];
    assert.deepEqual((await readList({ ...list, files: [...badFiles, ...list.files] }))!.files, list.files, 'a bad file is left out');
    const { more: _, ...noMore } = list;
    for (const more of [1.5, -1, '2']) assert.deepEqual(await readList({ ...list, more }), noMore, `a bad count: ${more}`);
    // 100 paths of 200 bytes pass the limit in bytes, though not in characters.
    assert.equal(await readList({ ...list, files: Array.from({ length: 100 }, () => ({ path: 'é'.repeat(100) })) }), undefined, 'over the limit');

    const readPatch = async (patch: object) => (await open({ patch })).patch;
    const largest = 'x'.repeat(LIMITS.patchBytes - 2);
    for (const patch of [{ to: 'a2', text: '@@ -1 +1 @@\n-a\n+b\n' }, { to: 'a2', text: largest, cut: true }]) assert.deepEqual(await readPatch(patch), patch);
    assert.deepEqual(await readPatch({ to: 'a2', text: '', cut: 'yes' }), { to: 'a2', text: '' });
    for (const patch of [{ text: 'x' }, { to: 'a2' }, { to: 'a2', text: `${largest}x` }, { to: 'a2', text: '\n'.repeat(LIMITS.patchBytes / 2) }]) assert.equal(await readPatch(patch), undefined);
  });

  test("a schedule, its removal and the agent's state of its schedules keep each well-formed field (R-45)", async () => {
    const key = await importChatKey(newChatKeyBytes());
    const keyId = newKeyId();
    const meta: MessageMeta = { conversationId: 4, senderId: alice.id, urgent: false, clientId: 'm1' };
    const open = async (fields: object) =>
      decryptContent(key, alice.identity.publicKeys.sign, meta, await encryptMessage(key, keyId, alice.identity.signPrivate, meta, { text: 'Schedule.', ...fields }));
    const read = async (schedule: object) => (await open({ schedule })).schedule;

    const task = { id: 's1', sentAt: 1, at: '09:00', days: [0, 6], text: 'Check the pull requests.', repo: 'team/app' };
    assert.deepEqual(await read(task), task);
    const full = { ...task, at: '23:59', days: [0, 1, 2, 3, 4, 5, 6], text: 'x'.repeat(LIMITS.messageLength), project: 4, harness: 'claude', model: 'opus', effort: 'high', mode: 'plan', asks: true, events: true, paused: true };
    assert.deepEqual(await read(full), full);
    assert.deepEqual(await read({ ...task, project: 'x', harness: 7, model: 'no spaces', effort: 'HIGH', mode: 'bypass', asks: 'yes', events: 1, paused: false }), task, 'a bad optional field is left out');
    assert.deepEqual(await read({ id: 's1', sentAt: 1, remove: true }), { id: 's1', sentAt: 1, remove: true });

    const bad = [
      { id: undefined }, { id: '' }, { id: 'x'.repeat(65) }, { sentAt: undefined },
      ...['9:00', '24:00', '09:60', '09:00:00', 900].map((at) => ({ at })),
      ...[[], [7], [-1], [1.5], ['1'], [1, 1], 1].map((days) => ({ days })),
      { repo: undefined }, { repo: 'app' }, { text: '' }, { text: 'x'.repeat(LIMITS.messageLength + 1) },
    ];
    for (const fields of bad) assert.equal(await read({ ...task, ...fields }), undefined, JSON.stringify(fields));

    const state = async (scheduleState: unknown) => (await open({ scheduleState })).scheduleState;
    const tasks = [{ id: 's1', sentAt: 4, next: 5 }, { id: 's2', skipped: 3 }, { id: 's3' }];
    assert.deepEqual(await state(tasks), tasks);
    assert.deepEqual(await state([]), []);
    assert.deepEqual(await state([null, { next: 5 }, { id: 's1', sentAt: 'now', next: 'soon', skipped: -1 }]), [{ id: 's1' }]);
    for (const wrong of [{}, 'x', 1]) assert.equal(await state(wrong), undefined);
    assert.equal(LIMITS.schedules, 20);
    assert.equal((await state(Array.from({ length: 21 }, (_, i) => ({ id: `s${i}` }))))!.length, 20);
  });

  test('a client id is base64url, so the server cannot move the kind into it and keep the signature (D-016)', async () => {
    const key = await importChatKey(newChatKeyBytes());
    const keyId = newKeyId();
    const meta: MessageMeta = { conversationId: 4, senderId: alice.id, urgent: false, clientId: 'U', kind: 'events' };
    const envelope = await encryptMessage(key, keyId, alice.identity.signPrivate, meta, { text: 'Ran the tests.' });
    const relabeled: MessageMeta = { ...meta, clientId: 'U|kind:events', kind: 'message' };
    await assert.rejects(decryptContent(key, alice.identity.publicKeys.sign, relabeled, envelope), TamperedMessageError);
    await assert.rejects(async () => encryptMessage(key, keyId, alice.identity.signPrivate, relabeled, 'Hi'), TamperedMessageError);
    for (const clientId of [crypto.randomUUID(), 'a-1_Z', '']) {
      const plain = { ...meta, clientId, kind: undefined };
      const sealed = await encryptMessage(key, keyId, alice.identity.signPrivate, plain, 'Hi');
      assert.equal((await decryptContent(key, alice.identity.publicKeys.sign, plain, sealed)).text, 'Hi');
    }
  });

  test('a shared pull request travels inside the envelope, and a card that points elsewhere is dropped', async () => {
    const key = await importChatKey(newChatKeyBytes());
    const keyId = newKeyId();
    const meta: MessageMeta = { conversationId: 4, senderId: alice.id, urgent: false, clientId: 'p1' };
    const pull = {
      repo: 'acme/app',
      number: 7,
      title: 'Add login page',
      url: 'https://github.com/acme/app/pull/7',
      draft: false,
      review: 'approved' as const,
      checks: 'failure' as const,
      conflicts: true,
    };
    const content = { text: 'Pull request acme/app#7: Add login page', pull };
    const envelope = await encryptMessage(key, keyId, alice.identity.signPrivate, meta, content);
    assert.deepEqual(await decryptContent(key, alice.identity.publicKeys.sign, meta, envelope), content);

    const elsewhere = { ...content, pull: { ...pull, url: 'https://evil.example/acme/app/pull/7' } };
    const opened = await decryptContent(key, alice.identity.publicKeys.sign, meta, await encryptMessage(key, keyId, alice.identity.signPrivate, meta, elsewhere));
    assert.equal(opened.pull, undefined, 'the text stays, the card goes');
    assert.equal(opened.text, content.text);
  });

  test('a file travels inside the signed envelope, and a malformed one is dropped (R-005)', async () => {
    const key = await importChatKey(newChatKeyBytes());
    const keyId = newKeyId();
    const meta: MessageMeta = { conversationId: 4, senderId: alice.id, urgent: false, clientId: 'f1' };
    const file = {
      id: 'a'.repeat(22),
      key: 'k'.repeat(43),
      hash: 'h'.repeat(43),
      name: 'poster.png',
      type: 'image/png',
      size: 120_000,
      width: 1600,
      height: 900,
      preview: 'data:image/webp;base64,UklGRg',
    };
    const content = { text: '📷 Photo', file };
    const envelope = await encryptMessage(key, keyId, alice.identity.signPrivate, meta, content);
    assert.deepEqual(await decryptContent(key, alice.identity.publicKeys.sign, meta, envelope), content);
    assert.equal(await decryptMessage(key, alice.identity.publicKeys.sign, meta, envelope), '📷 Photo');

    const open = async (raw: object) =>
      (await decryptContent(key, alice.identity.publicKeys.sign, meta, await encryptMessage(key, keyId, alice.identity.signPrivate, meta, { text: 'File', file: raw as typeof file }))).file;
    const { preview: _, ...withoutPreview } = file;
    assert.deepEqual(await open({ ...file, preview: 'https://evil.example/track.png' }), withoutPreview, 'a preview is only an inline image');
    assert.equal(await open({ ...file, type: 'text/html' }), undefined, 'a type off the list');
    assert.equal(await open({ ...file, key: 'short' }), undefined);
    for (const hash of ['short', '', null, 7]) assert.equal(await open({ ...file, hash }), undefined, 'a malformed hash is no missing one');
    const { hash: _hash, ...unhashed } = file;
    assert.deepEqual(await open(unhashed), unhashed, 'a file from before D-354');
    assert.equal(await open({ ...file, size: -1 }), undefined);
  });

  test('a file opens only with its own key and hash, unchanged', async (t) => {
    const plain = new TextEncoder().encode('%PDF-1.7 draft');
    const sealed = await encryptFile(plain);
    assert.equal(sealed.data.length, plain.length + 28, 'an IV and a tag, no padding');
    assert.deepEqual(await decryptFile(sealed, sealed.data), plain);
    const flipped = sealed.data.slice();
    flipped[20]! ^= 1;
    await assert.rejects(decryptFile(sealed, flipped), TamperedMessageError);
    await assert.rejects(decryptFile({ ...sealed, key: (await encryptFile(plain)).key }, sealed.data), TamperedMessageError);
    const { hash } = await encryptFile(new TextEncoder().encode('%PDF-1.7 other'));
    t.mock.timers.enable({ apis: ['Date'], now: UNHASHED_FILES_UNTIL - 1 });
    for (const wrong of [hash, sealed.hash.slice(1), '']) await assert.rejects(decryptFile({ key: sealed.key, hash: wrong }, sealed.data), TamperedMessageError);
    assert.deepEqual(await decryptFile({ key: sealed.key }, sealed.data), plain, 'a file from before D-354');
    t.mock.timers.setTime(UNHASHED_FILES_UNTIL);
    await assert.rejects(decryptFile({ key: sealed.key }, sealed.data), TamperedMessageError);
    assert.deepEqual(await decryptFile(sealed, sealed.data), plain);
  });

  test("a received file must be on the list, and its first bytes must match the type its name claims", () => {
    const bytes = (...values: number[]) => new Uint8Array([...values, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const text = (value: string) => new TextEncoder().encode(value);
    assert.equal(fileTypeOf('photo.JPG', bytes(0xff, 0xd8, 0xff, 0xe0)), 'image/jpeg');
    assert.equal(fileTypeOf('shot.png', bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)), 'image/png');
    assert.equal(fileTypeOf('anim.gif', text('GIF89a......')), 'image/gif');
    assert.equal(fileTypeOf('pic.webp', text('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp');
    assert.equal(fileTypeOf('report.pdf', text('%PDF-1.7')), 'application/pdf');
    assert.equal(fileTypeOf('slides.pptx', bytes(0x50, 0x4b, 0x03, 0x04)), 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    assert.equal(fileTypeOf('code.zip', bytes(0x50, 0x4b, 0x03, 0x04)), 'application/zip');
    assert.equal(fileTypeOf('old.doc', bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)), 'application/msword');
    assert.equal(fileTypeOf('notes.txt', text('Meet at 7 ✓')), 'text/plain');
    assert.equal(fileTypeOf('big.txt', text('Meet at 7 ✓').slice(0, -1)), 'text/plain', 'the first bytes of a large file may end inside a character (K-494)');

    assert.equal(fileTypeOf('report.pdf', bytes(0x50, 0x4b, 0x03, 0x04)), null, 'a zip named as a PDF');
    assert.equal(fileTypeOf('photo.jpg', text('<svg onload=alert(1)>')), null);
    assert.equal(fileTypeOf('notes.txt', bytes(0x4d, 0x5a, 0x90)), null, 'a program named as text');
    assert.equal(fileTypeOf('setup.pdf', bytes(0x4d, 0x5a, 0x90)), null, 'a program renamed to .pdf');
    assert.equal(fileTypeOf('notes.txt', new Uint8Array([0xc3, 0x28])), null, 'text that is not UTF-8');
    for (const name of ['page.html', 'logo.svg', 'setup.exe', 'run.sh', 'macro.docm', 'noextension', 'photo.constructor', 'x.__proto__', 'a.toString']) {
      assert.equal(fileTypeOf(name, text('anything')), null, name);
    }
  });

  test('a request about a board card travels inside the envelope, and a malformed one is dropped (the card-notes decision)', async () => {
    const key = await importChatKey(newChatKeyBytes());
    const keyId = newKeyId();
    const meta: MessageMeta = { conversationId: 4, senderId: alice.id, urgent: false, clientId: 'n1' };
    const open = async (content: object) => decryptContent(key, alice.identity.publicKeys.sign, meta, await encryptMessage(key, keyId, alice.identity.signPrivate, meta, content as MessageContent));
    const content = { text: 'Asks you to mark K-4 ready: Fix it', card: { kind: 'ready' as const, card: 'K-4', docId: 'd1', section: 's1' } };
    const opened = await open(content);
    assert.deepEqual(opened, content);
    assert.equal(previewOf(opened), content.text, 'the notification shows the text');
    for (const card of [{ ...content.card, kind: 'merge' }, { ...content.card, card: 'K-4; drop' }, { ...content.card, docId: 'x'.repeat(65) }, { ...content.card, section: 3 }, 'K-4']) {
      const dropped = await open({ ...content, card });
      assert.deepEqual(dropped, { text: content.text }, 'the text stays, the card goes');
    }
    assert.deepEqual(await open({ text: 'Hi' }), { text: 'Hi' }, 'a message without it opens as before');
  });

  test('a link or connect request and its answer travel inside the envelope, and a malformed one is dropped (D-152)', async () => {
    const key = await importChatKey(newChatKeyBytes());
    const meta: MessageMeta = { conversationId: 4, senderId: alice.id, urgent: false, clientId: 'l1' };
    const open = async (content: object) => decryptContent(key, alice.identity.publicKeys.sign, meta, await encryptMessage(key, newKeyId(), alice.identity.signPrivate, meta, content as MessageContent));
    for (const ask of [
      { kind: 'link', step: 'request', harness: 'Codex' },
      { kind: 'link', step: 'approve', to: 'c1', sentAt: 5 },
      { kind: 'link', step: 'decline', to: 'c1', sentAt: 5 },
      { kind: 'link', step: 'done', to: 'c1' },
      { kind: 'link', step: 'failed', to: 'c1', note: 'Too old.' },
      { kind: 'connect', step: 'request', repo: 'acme/app', folder: '~/code/app' },
      { kind: 'connect', step: 'approve', to: 'c1', sentAt: 5, repo: 'acme/app', folder: '~/code/app' },
      { kind: 'connect', step: 'decline', to: 'c1', sentAt: 5 },
      { kind: 'connect', step: 'done', to: 'c1' },
    ]) assert.deepEqual((await open({ text: 'x', ask })).ask, ask);
    for (const ask of [{ kind: 'link', step: 'request' }, { kind: 'link', step: 'approve', to: 'c1' }, { kind: 'link', step: 'approve', to: 'c1', sentAt: 0 }, { kind: 'link', step: 'remove', to: 'c1' }, { kind: 'connect', step: 'request', harness: 'Codex' }, { kind: 'connect', step: 'request', repo: '../x', folder: '~/app' }, { kind: 'connect', step: 'request', repo: 'acme/app' }, { kind: 'connect', step: 'approve', to: 'c1', sentAt: 5, repo: 'acme/app' }, 'link']) {
      assert.deepEqual(await open({ text: 'x', ask }), { text: 'x' });
    }
  });

  test("an agent's question and its owner's answer travel inside the envelope, signed, and a malformed one is dropped (D-120)", async () => {
    const key = await importChatKey(newChatKeyBytes());
    const meta: MessageMeta = { conversationId: 4, senderId: alice.id, urgent: false, clientId: 'q1' };
    const open = async (content: object, as: MessageMeta = meta) => decryptContent(key, alice.identity.publicKeys.sign, as, await encryptMessage(key, newKeyId(), alice.identity.signPrivate, meta, content as MessageContent));
    const question = { kind: 'question', request: 5, what: 'run', detail: 'npm test', expires: 9 } as const;
    const options = [{ label: 'Tea', description: 'Hot' }, { label: 'Coffee', description: '' }];
    const questions = [{ header: 'Drink', question: 'Which?', options }, { header: 'With', question: 'With what?', options, multi: true as const }];
    for (const permit of [
      question,
      { kind: 'question', to: 'p1', what: 'edit', detail: '', expires: 9 },
      { kind: 'question', to: 'p1', what: 'other', detail: 'x', questions, expires: 9 },
      { kind: 'answer', to: 'q1', decision: 'once', answers: ['Tea', 'Milk, sugar'], seen: 'h', sentAt: 5 },
      { kind: 'answer', to: 'q1', decision: 'once', seen: await permitHash(question), sentAt: 5 },
      { kind: 'answer', to: 'q1', decision: 'run', seen: 'h', sentAt: 5 },
      { kind: 'answer', to: 'q1', decision: 'deny', seen: 'h', sentAt: 5 },
      ...(['allowed', 'allowedForRun', 'denied', 'expired', 'stopped', 'stale'] as const).map((outcome) => ({ kind: 'settled', to: 'q1', outcome })),
    ]) assert.deepEqual((await open({ text: 'x', permit })).permit, permit);
    for (const permit of [
      { kind: 'question', what: 'run', detail: 'x', expires: 9 },
      { kind: 'question', request: 5, to: 'p1', what: 'run', detail: 'x', expires: 9 },
      { kind: 'question', request: 5, what: 'format', detail: 'x', expires: 9 },
      { kind: 'question', request: 5, what: 'run', expires: 9 },
      { kind: 'answer', to: 'q1', decision: 'always', seen: 'h', sentAt: 5 },
      { kind: 'answer', to: 'q1', decision: 'once', sentAt: 5 },
      { kind: 'answer', to: 'q1', decision: 'once', seen: 'h' },
      { kind: 'answer', decision: 'once', seen: 'h', sentAt: 5 },
      { kind: 'settled', to: 'q1', outcome: 'maybe' },
      'question',
    ]) assert.deepEqual(await open({ text: 'x', permit }), { text: 'x' });
    const [drink] = questions;
    for (const bad of [
      'Tea?', [], Array(5).fill(drink), [null], [{ ...drink, header: undefined }], [{ ...drink, question: '' }], [{ ...drink, question: 'x'.repeat(4001) }],
      [{ ...drink, options: [options[0]] }], [{ ...drink, options: Array(5).fill(options[0]) }], [{ ...drink, options: [options[0], { label: 'Coffee' }] }],
    ]) assert.deepEqual((await open({ text: 'x', permit: { ...question, questions: bad } })).permit, question, JSON.stringify(bad).slice(0, 80));
    const seen = { kind: 'answer', to: 'q1', decision: 'once', seen: 'h', sentAt: 5 };
    for (const bad of ['Tea', [], [''], [1], Array(5).fill('Tea'), ['x'.repeat(4001)]]) assert.deepEqual((await open({ text: 'x', permit: { ...seen, answers: bad } })).permit, seen);
    assert.equal(previewOf({ text: 'Your agent asks you:\nDrink: Which?', permit: { ...question, questions } }), 'Your agent asks you a question');
    assert.notEqual(await permitHash(question), await permitHash({ ...question, detail: 'rm -rf /' }));
    assert.notEqual(await permitHash(question), await permitHash({ ...question, what: 'edit' }));
    const sealed = await encryptMessage(key, newKeyId(), alice.identity.signPrivate, meta, { text: 'x', permit: { kind: 'answer', to: 'q1', decision: 'deny', seen: 'h', sentAt: 5 } });
    await assert.rejects(decryptContent(key, alice.identity.publicKeys.sign, { ...meta, clientId: 'q2' }, sealed), TamperedMessageError);
    const run = { kind: 'request', card: 'K-1', title: 'T', docId: 'd', section: 's', runtime: 3, sentAt: 1, asks: true };
    assert.deepEqual((await open({ text: 'x', run })).run, run);
    assert.equal(((await open({ text: 'x', run: { ...run, asks: 'yes' } })).run as { asks?: true }).asks, undefined);
    assert.deepEqual((await open({ text: 'x', run: { ...run, events: true } })).run, { ...run, events: true });
    assert.equal(((await open({ text: 'x', run: { ...run, events: 'yes' } })).run as { events?: true }).events, undefined);
    const prompt = { kind: 'prompt', project: 2, sentAt: 1, asks: true };
    assert.deepEqual((await open({ text: 'x', prompt })).prompt, prompt);
    assert.deepEqual((await open({ text: 'x', prompt: { kind: 'prompt', sentAt: 1 } })).prompt, { kind: 'prompt', sentAt: 1 });
    assert.equal(previewOf({ text: 'Your agent asks your permission to run a command:\nnpm test', permit: question }), 'Your agent asks your permission');
  });

  test('a setup choice keeps the harnesses it links, and drops names of the wrong shape', async () => {
    const key = await importChatKey(newChatKeyBytes());
    const meta: MessageMeta = { conversationId: 4, senderId: alice.id, urgent: false, clientId: 's1' };
    const choice = { claudeMd: false, skills: [], noAttribution: false };
    const open = async (setup: object) => (await decryptContent(key, alice.identity.publicKeys.sign, meta, await encryptMessage(key, newKeyId(), alice.identity.signPrivate, meta, { text: 'x', setup } as MessageContent))).setup;
    assert.deepEqual(await open({ sentAt: 5, choice: { ...choice, linked: ['Claude Code', 3, 'Codex'], off: [] } }), { sentAt: 5, choice: { ...choice, linked: ['Claude Code', 'Codex'], off: [] } });
    assert.deepEqual(await open({ sentAt: 5, choice }), { sentAt: 5, choice }, 'a page from before linking sends none');
  });

  test('a setup choice validates hiddenModels, caps limits, and keeps old payloads unchanged', async () => {
    const key = await importChatKey(newChatKeyBytes());
    const meta: MessageMeta = { conversationId: 4, senderId: alice.id, urgent: false, clientId: 's2' };
    const choice = { claudeMd: false, skills: [], noAttribution: false };
    const openChoice = async (rawChoice: object) =>
      (await decryptContent(key, alice.identity.publicKeys.sign, meta, await encryptMessage(key, newKeyId(), alice.identity.signPrivate, meta, { text: 'x', setup: { sentAt: 5, choice: rawChoice } } as MessageContent))).setup!.choice;

    const valid = { 'Claude Code': ['claude-haiku-5-5', 'claude-fable-5-2'], Codex: ['gpt-5.4:mini'] };
    assert.deepEqual(await openChoice({ ...choice, hiddenModels: valid }), { ...choice, hiddenModels: valid });

    const openedState = await decryptContent(
      key,
      alice.identity.publicKeys.sign,
      meta,
      await encryptMessage(key, newKeyId(), alice.identity.signPrivate, meta, {
        text: 'x',
        setupState: { to: 's1', claudeMd: false, skills: [], choice: { ...choice, hiddenModels: valid }, applied: { ...choice, hiddenModels: valid, at: 9 } },
      }),
    );
    assert.deepEqual(openedState.setupState?.choice.hiddenModels, valid);
    assert.deepEqual(openedState.setupState?.applied?.hiddenModels, valid);

    const oldOpened = await openChoice(choice);
    assert.deepEqual(oldOpened, choice);

    for (const bad of [null, 'Claude Code', 42, ['claude-haiku-5-5'], {}, { 'Claude Code': [] }, { '': ['claude-haiku-5-5'] }, { ['h'.repeat(LIMITS.harnessFieldLength + 1)]: ['claude-haiku-5-5'] }, { Codex: ['bad model', 'x'.repeat(65), 7] }, { Codex: 'gpt-5' }]) {
      const opened = await openChoice({ ...choice, hiddenModels: bad });
      assert.deepEqual(opened, choice, JSON.stringify(bad));
    }

    const mixed = {
      '': ['claude-haiku-5-5'],
      ['h'.repeat(LIMITS.harnessFieldLength + 1)]: ['claude-haiku-5-5'],
      Codex: 'gpt-5',
      Empty: [],
      'Only Invalid': ['not valid', 'y'.repeat(65), null],
      'Claude Code': ['valid-1', 'bad model', 3, 'valid-2'],
    };
    assert.deepEqual(await openChoice({ ...choice, hiddenModels: mixed }), { ...choice, hiddenModels: { 'Claude Code': ['valid-1', 'valid-2'] } });

    const manyModels = Array.from({ length: 25 }, (_, i) => `model-${i}`);
    const manyHarnesses = Object.fromEntries(Array.from({ length: LIMITS.harnesses + 3 }, (_, i) => [`Harness ${i}`, manyModels]));
    const capped = (await openChoice({ ...choice, hiddenModels: manyHarnesses }))!.hiddenModels!;
    assert.equal(Object.keys(capped).length, LIMITS.harnesses);
    assert.deepEqual(Object.keys(capped), Array.from({ length: LIMITS.harnesses }, (_, i) => `Harness ${i}`));
    for (const list of Object.values(capped)) assert.deepEqual(list, manyModels.slice(0, 20));
  });

  test('the usage of a setup answer opens as it was sealed, and what does not fit is left out (R-55)', async () => {
    const key = await importChatKey(newChatKeyBytes());
    const meta: MessageMeta = { conversationId: 4, senderId: alice.id, urgent: false, clientId: 's3' };
    const state = { to: 's1', claudeMd: false, skills: [], choice: { claudeMd: false, skills: [], noAttribution: false } };
    const seal = (usage: unknown) => encryptMessage(key, newKeyId(), alice.identity.signPrivate, meta, { text: 'x', setupState: { ...state, usage } } as MessageContent);
    const open = async (usage: unknown) => (await decryptContent(key, alice.identity.publicKeys.sign, meta, await seal(usage))).setupState!;

    const tokens = { input: 12, output: 340, cacheRead: 4_100_000_000, cacheWrite: 900 };
    const claude = { harness: 'Claude Code', turns: 2, ms: 61_000, models: [{ model: 'claude-opus-5-5', tokens, usd: 1.25 }, { model: '', usd: 0 }] };
    const hermes = { harness: 'Hermes', turns: 1, ms: 900, models: [{ model: 'gemini-4' }] };
    const usage = { plans: [{ harness: 'Codex', at: 1_798_000_000_000, limits: { session: 40, week: 100 }, ends: { week: 1_798_400_000 } }], spent: { today: [claude], week: [claude, hermes], month: [claude, hermes] } };
    assert.deepEqual((await open(usage)).usage, usage);
    assert.ok(!atob((await seal(usage)).ct.replace(/-/g, '+').replace(/_/g, '/')).includes('claude-opus'), 'nothing reads in what the server gets');
    assert.deepEqual(await open(undefined), state, 'an agent from before usage sends none');

    const none = { today: [], week: [], month: [] };
    for (const bad of [null, 7, {}, { plans: [] }, { plans: {}, spent: none }, { plans: [], spent: null }]) assert.deepEqual(await open(bad), state, JSON.stringify(bad));
    const plan = usage.plans[0]!;
    for (const bad of [null, { ...plan, at: 0 }, { ...plan, harness: 3 }, { ...plan, limits: { session: 101 } }, { ...plan, limits: {} }]) assert.deepEqual((await open({ plans: [bad, plan], spent: none })).usage, { plans: [plan], spent: none }, JSON.stringify(bad));
    for (const bad of [null, { ...claude, turns: -1 }, { ...claude, ms: 'long' }, { ...claude, models: {} }]) assert.deepEqual((await open({ plans: [], spent: { ...none, today: [bad, hermes] } })).usage!.spent.today, [hermes], JSON.stringify(bad));
    const models = [{ model: 'bad name', tokens }, { model: 'a', tokens: { ...tokens, output: 1.5 }, usd: -1 }, { model: 'b', tokens, usd: Infinity }];
    assert.deepEqual((await open({ plans: [], spent: { ...none, today: [{ ...claude, models }] } })).usage!.spent.today[0]!.models, [{ model: 'a' }, { model: 'b', tokens }]);
  });

  test('the harnesses a pairing asks to link open only with its code, for its agent, and whole', async () => {
    const code = newPairingCode();
    const { publicKeys } = alice.identity;
    const picks = [{ name: 'Claude Code', version: '2.1.300', signedIn: true }, { name: 'Codex' }];
    const sealed = await sealPicks(code, publicKeys, picks);
    assert.ok(!atob(sealed.replace(/-/g, '+').replace(/_/g, '/')).includes('Claude'), 'nothing reads in the blob');
    assert.deepEqual(await openPicks(code, publicKeys, sealed), picks);
    assert.deepEqual(await openPicks(newPairingCode(), publicKeys, sealed), [], 'another code');
    assert.deepEqual(await openPicks(code, bob.identity.publicKeys, sealed), [], 'another agent');
    const bytes = fromBase64Url(sealed);
    bytes[bytes.length - 1]! ^= 1;
    assert.deepEqual(await openPicks(code, publicKeys, toBase64Url(bytes)), [], 'one flipped byte');
  });

  test('the account a pairing replaces opens only with its code, for its agent, and never from picks (D-093)', async () => {
    const code = newPairingCode();
    const { publicKeys } = alice.identity;
    const sealed = await sealReplaces(code, publicKeys, 42);
    assert.equal(sealed.length, LIMITS.pairingReplaces, 'the one length the server takes');
    assert.equal(await openReplaces(code, publicKeys, sealed), 42);
    assert.equal(await openReplaces(newPairingCode(), publicKeys, sealed), undefined, 'another code');
    assert.equal(await openReplaces(code, bob.identity.publicKeys, sealed), undefined, 'another agent');
    assert.equal(await openReplaces(code, publicKeys, await sealPicks(code, publicKeys, [])), undefined, 'a picks blob');
    assert.deepEqual(await openPicks(code, publicKeys, sealed), [], 'read as picks');
  });

  test('a run request and its reports travel inside the envelope, and a malformed one is dropped (R-027)', async () => {
    const key = await importChatKey(newChatKeyBytes());
    const keyId = newKeyId();
    const meta: MessageMeta = { conversationId: 4, senderId: alice.id, urgent: false, clientId: 'r1' };
    const open = async (run: object) => {
      const envelope = await encryptMessage(key, keyId, alice.identity.signPrivate, meta, { text: 'Run K-12', run: run as RunDTO });
      return (await decryptContent(key, alice.identity.publicKeys.sign, meta, envelope)).run;
    };
    const unsigned = { kind: 'request', card: 'K-12', title: 'Bad keys', docId: 'd'.repeat(22), section: 's'.repeat(11), runtime: 7 };
    const request = { ...unsigned, sentAt: 1_790_000_000_000 };
    assert.deepEqual(await open(request), request);
    assert.deepEqual(await open({ ...unsigned, sentAt: 'now' }), unsigned);
    const done = { kind: 'done', request: 42, branch: 'agent/k12-bad-keys', pull: { repo: 'acme/app', number: 9 }, note: 'Two files.' };
    assert.deepEqual(await open(done), done);
    assert.deepEqual(await open({ kind: 'failed', request: 42, pull: { repo: 'acme/app', number: 'nine' } }), { kind: 'failed', request: 42 });
    for (const bad of [
      { ...request, card: 'X-1' },
      { ...request, runtime: 0 },
      { ...request, docId: 'd'.repeat(65) },
      { kind: 'started', request: 42 },
      { kind: 'done', request: -1 },
    ]) {
      assert.equal(await open(bad), undefined, JSON.stringify(bad));
    }
  });

  test('a draft that changes a card names its doc and section by their ids, and is dropped with any other (K-144)', async () => {
    const key = await importChatKey(newChatKeyBytes());
    const meta: MessageMeta = { conversationId: 4, senderId: alice.id, urgent: false, clientId: 'k1' };
    const open = async (content: object) => decryptContent(key, alice.identity.publicKeys.sign, meta, await encryptMessage(key, newKeyId(), alice.identity.signPrivate, meta, content as MessageContent));
    const change = { card: 'K-4', doc: newKeyId(), section: newKeyId().slice(0, 11), seen: 'h' };
    const sent = (replaces: object) => {
      const card = { kind: 'K', title: 'Fix it', body: 'Now.', replaces };
      return { proposal: { board: { kind: 'proposal', project: 1, repo: 'acme/app', card } }, report: { run: { kind: 'draft', request: 5, card } }, answer: { prompt: { kind: 'answer', to: 'p1', card } } };
    };
    for (const content of Object.values(sent(change))) assert.deepEqual(await open({ text: 'x', ...content }), { text: 'x', ...content });
    const kept: string[] = [];
    for (const bad of [{ section: '../../../conversations/12/leave?' }, { section: 'title' }, { doc: '../conversations/12/leave?' }])
      for (const [kind, content] of Object.entries(sent({ ...change, ...bad }))) if (JSON.stringify(await open({ text: 'x', ...content })).includes('replaces')) kept.push(`${kind} ${JSON.stringify(bad)}`);
    assert.deepEqual(kept, []);
  });

  test('a card names who still has to review; a card from before reviewers keeps none, not an empty list', async () => {
    const key = await importChatKey(newChatKeyBytes());
    const keyId = newKeyId();
    const meta: MessageMeta = { conversationId: 4, senderId: alice.id, urgent: false, clientId: 'p2' };
    const open = async (pull: object) => {
      const content = { text: 'Pull request', pull: pull as PullCardDTO };
      const envelope = await encryptMessage(key, keyId, alice.identity.signPrivate, meta, content);
      return (await decryptContent(key, alice.identity.publicKeys.sign, meta, envelope)).pull;
    };
    const old = {
      repo: 'acme/app',
      number: 8,
      title: 'Add sign-up page',
      url: 'https://github.com/acme/app/pull/8',
      draft: false,
      review: 'review_required' as const,
      checks: null,
      conflicts: false,
    };
    const card = { ...old, reviewers: ['bob', 'acme/designers'], assignees: ['alice'] };

    assert.deepEqual(await open(card), card);
    assert.deepEqual(await open(old), old);
    assert.deepEqual(await open({ ...card, auto: true }), card, 'a card from before D-050 loses its automatic mark');
    const odd = await open({ ...card, reviewers: ['bob', 42, 'two words', 'a/b/c'], assignees: 'alice' });
    assert.deepEqual([odd!.reviewers, odd!.assignees], [['bob'], undefined]);
  });

  test('a reply can quote a card from GitHub, which has no sender, as sender 0', async () => {
    const key = await importChatKey(newChatKeyBytes());
    const keyId = newKeyId();
    const meta: MessageMeta = { conversationId: 4, senderId: alice.id, urgent: false, clientId: 'q1' };
    const quoting = async (senderId: number) => {
      const content = { text: 'On it', replyTo: { id: 12, senderId, text: 'octo opened a pull request' } };
      const envelope = await encryptMessage(key, keyId, alice.identity.signPrivate, meta, content);
      return (await decryptContent(key, alice.identity.publicKeys.sign, meta, envelope)).replyTo;
    };
    assert.deepEqual(await quoting(0), { id: 12, senderId: 0, text: 'octo opened a pull request' });
    assert.equal(await quoting(-1), undefined);
  });

  test('the creator can wrap the chat key for their own other devices', async () => {
    const raw = newChatKeyBytes();
    const keyId = newKeyId();
    const forSelf = await wrapChatKey(raw, alice, { id: alice.id, dh: alice.identity.publicKeys.dh }, keyId, 1);
    const key = await unwrapChatKey(forSelf, alice, { id: alice.id, dh: alice.identity.publicKeys.dh }, keyId, 1);
    assert.equal(key.extractable, false);
  });

  test('padding fills the content to the next band, and comes off again', () => {
    const bytes = (length: number) => new Uint8Array(length).map((_, i) => 32 + (i % 90));
    for (const [length, band] of [
      [0, 256],
      [255, 256],
      [256, 512],
      [511, 512],
      [512, 1024],
      [5000, 8192],
    ] as const) {
      const padded = padContent(bytes(length));
      assert.equal(padded.length, band, `${length} bytes pad to ${band}`);
      assert.deepEqual(unpadContent(padded), bytes(length));
    }
  });

  test('a reaction, a take-back and a short message give ciphertexts of the same length', async () => {
    const key = await importChatKey(newChatKeyBytes());
    const keyId = newKeyId();
    const sign = alice.identity.signPrivate;
    const message = (clientId: string): MessageMeta => ({ conversationId: 4, senderId: alice.id, urgent: false, clientId });
    const reaction = (clientId: string): MessageMeta => ({ ...message(clientId), kind: 'reaction' });
    const lengths = await Promise.all([
      encryptMessage(key, keyId, sign, message('m1'), 'ok'),
      encryptMessage(key, keyId, sign, message('m2'), 'See you at the library at six, bring the slides'),
      encryptMessage(key, keyId, sign, reaction('r1'), { text: '', reaction: { messageId: 12, emoji: '❤️' } }),
      encryptMessage(key, keyId, sign, reaction('r2'), { text: '', reaction: { messageId: 12, emoji: '👍' } }),
      encryptMessage(key, keyId, sign, reaction('r3'), { text: '', reaction: { messageId: 12, emoji: '' } }),
      encryptMessage(key, keyId, sign, reaction('r4'), {
        text: '',
        reaction: { messageId: 2 ** 31 - 1, emoji: '👨‍👩‍👧‍👦', senderId: 2 ** 31 - 1, clientId: crypto.randomUUID() },
      }),
    ]).then((envelopes) => envelopes.map((e) => fromBase64Url(e.ct).length));
    assert.deepEqual(lengths, Array(6).fill(PAD_MIN_BYTES + 16), 'the smallest band plus the AES-GCM tag');

    const longer = await encryptMessage(key, keyId, sign, message('m3'), 'x'.repeat(300));
    assert.equal(fromBase64Url(longer.ct).length, 2 * PAD_MIN_BYTES + 16);
    assert.equal(await decryptMessage(key, alice.identity.publicKeys.sign, message('m3'), longer), 'x'.repeat(300));
  });

  test('a message from before padding still opens', async () => {
    const key = await importChatKey(newChatKeyBytes());
    const keyId = newKeyId();
    const meta: MessageMeta = { conversationId: 4, senderId: alice.id, urgent: false, clientId: 'old1' };
    const head = `webchat/msg/v1|conv:${meta.conversationId}|kid:${keyId}|from:${meta.senderId}|urgent:0|cid:${meta.clientId}`;
    const subtle = globalThis.crypto.subtle;
    const encode = (text: string) => new TextEncoder().encode(text);
    const iv = toBase64Url(globalThis.crypto.getRandomValues(new Uint8Array(12)));
    const text = 'Sent before envelopes were padded';
    const ct = toBase64Url(
      await subtle.encrypt({ name: 'AES-GCM', iv: fromBase64Url(iv), additionalData: encode(head) }, key, encode(JSON.stringify({ text }))),
    );
    const sig = toBase64Url(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, alice.identity.signPrivate, encode(`${head}|iv:${iv}|ct:${ct}`)));
    assert.ok(fromBase64Url(ct).length < PAD_MIN_BYTES, 'not padded');
    assert.equal(await decryptMessage(key, alice.identity.publicKeys.sign, meta, { v: 1, kid: keyId, iv, ct, sig }), text);
  });

  test('messages decrypt only unchanged, with their original metadata, from their real sender', async () => {
    const keyId = newKeyId();
    const chatKey = await importChatKey(newChatKeyBytes());
    const meta: MessageMeta = { conversationId: 7, senderId: alice.id, urgent: true, clientId: 'c2' };
    const text = 'Call me now — it is urgent 🚨';
    const envelope = await encryptMessage(chatKey, keyId, alice.identity.signPrivate, meta, text);
    const aliceSign = alice.identity.publicKeys.sign;

    assert.equal(await decryptMessage(chatKey, aliceSign, meta, envelope), text);
    assert.ok(!JSON.stringify(envelope).includes('urgent'), 'no plain text in the envelope');

    const flipped = { ...envelope, ct: (envelope.ct.startsWith('A') ? 'B' : 'A') + envelope.ct.slice(1) };
    await assert.rejects(decryptMessage(chatKey, aliceSign, meta, flipped), /bad signature/);
    for (const changed of [
      { ...meta, urgent: false },
      { ...meta, senderId: bob.id },
      { ...meta, conversationId: 8 },
      { ...meta, clientId: 'c3' },
    ]) {
      await assert.rejects(decryptMessage(chatKey, aliceSign, changed, envelope), /bad signature/);
    }
    await assert.rejects(decryptMessage(chatKey, aliceSign, meta, { ...envelope, kid: newKeyId() }), /bad signature/);

    const forged = await encryptMessage(chatKey, keyId, bob.identity.signPrivate, meta, 'I owe Bob money');
    await assert.rejects(decryptMessage(chatKey, aliceSign, meta, forged), /bad signature/);

    const wrongKey = await importChatKey(newChatKeyBytes());
    await assert.rejects(decryptMessage(wrongKey, aliceSign, meta, envelope), /decryption failed/);
  });

  test('a doc revision opens only in its own doc and section, from its author, and never as a message', async () => {
    const key = await importChatKey(newChatKeyBytes());
    const keyId = newKeyId();
    const meta: DocMeta = { conversationId: 7, authorId: alice.id, docId: newKeyId(), section: 'goals' };
    const content = { text: '## Goals\n\n- Ship the export', pos: 2 };
    const envelope = await encryptDoc(key, keyId, alice.identity.signPrivate, meta, content);
    const aliceSign = alice.identity.publicKeys.sign;
    assert.deepEqual(await decryptDoc(key, aliceSign, meta, envelope), content);
    for (const moved of [{ ...meta, section: 'title' }, { ...meta, docId: newKeyId() }, { ...meta, conversationId: 8 }, { ...meta, authorId: bob.id }]) {
      await assert.rejects(decryptDoc(key, aliceSign, moved, envelope), /bad signature/);
    }
    const asMessage: MessageMeta = { conversationId: 7, senderId: alice.id, urgent: false, clientId: 'd1' };
    await assert.rejects(decryptContent(key, aliceSign, asMessage, envelope), /bad signature/);
    const forged = await encryptDoc(key, keyId, bob.identity.signPrivate, meta, { text: 'Bob wrote this' });
    await assert.rejects(decryptDoc(key, aliceSign, meta, forged), /bad signature/);
    const title = await encryptDoc(key, keyId, alice.identity.signPrivate, meta, { text: 'Decisions', board: 'decisions', extra: 1 } as DocContent);
    assert.deepEqual(await decryptDoc(key, aliceSign, meta, title), { text: 'Decisions', board: 'decisions' });
    const opened = await encryptDoc(key, keyId, alice.identity.signPrivate, meta, { text: '### K-1: Bug', pos: 1, opened: true });
    assert.deepEqual(await decryptDoc(key, aliceSign, meta, opened), { text: '### K-1: Bug', pos: 1, opened: true });
    const loose = await encryptDoc(key, keyId, alice.identity.signPrivate, meta, { text: '### K-1: Bug', opened: 'yes' } as unknown as DocContent);
    assert.deepEqual(await decryptDoc(key, aliceSign, meta, loose), { text: '### K-1: Bug' });
  });

  test('a chat key id names the key, the kind of chat and the two people of a direct one, and shows which ids are for the same key (K-315)', async () => {
    const raw = Uint8Array.from({ length: 32 }, (_, i) => i);
    const id = await chatKeyId(raw, 'direct', [1, 2]);
    const group = await chatKeyId(raw, 'group', [1, 2]);
    assert.deepEqual([id, group], ['u-MHwz2jR7ZDm-NgcMXy8Q', 'u-MHwz2jAR6mH-BZN6384g']);
    assert.deepEqual([await chatKeyId(raw, 'direct', [2, 1]), await chatKeyId(raw, 'group', [3, 4, 5])], [id, group]);
    const others = await Promise.all([chatKeyId(raw, 'direct', [1, 3]), chatKeyId(raw, 'direct', [11, 2]), chatKeyId(raw, 'channel', [1, 2]), chatKeyId(newChatKeyBytes(), 'direct', [1, 2])]);
    assert.equal(new Set([id, group, ...others]).size, 6);
    assert.deepEqual([group, ...others].map((other) => [other.length, sameMark(other, id)]), [[22, true], [22, true], [22, true], [22, true], [22, false]]);
  });

  test('safety codes match on both sides and change when a key changes', async () => {
    const a = { id: alice.id, keys: alice.identity.publicKeys };
    const b = { id: bob.id, keys: bob.identity.publicKeys };
    const code = await safetyCode(a, b);
    assert.deepEqual(code, await safetyCode(b, a));
    assert.equal(code.length, 12);
    for (const group of code) assert.match(group, /^\d{5}$/);
    assert.notDeepEqual(code, await safetyCode(a, { id: bob.id, keys: carol.identity.publicKeys }));
    assert.notEqual(await keyFingerprint(a.keys), await keyFingerprint(b.keys));
  });
});
