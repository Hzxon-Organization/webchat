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
  padContent,
  PAD_MIN_BYTES,
  safetyCode,
  sealIdentity,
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
import { fileTypeOf, previewOf, type PullCardDTO } from '../shared/types.ts';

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

    const reply = { text: 'Yes', replyTo: { id: 12, senderId: bob.id, text: 'x'.repeat(500) } };
    const plain = { ...meta, kind: undefined };
    const opened = await decryptContent(key, alice.identity.publicKeys.sign, plain, await encryptMessage(key, keyId, alice.identity.signPrivate, plain, reply));
    assert.equal(opened.replyTo!.text.length, 160, 'a quote is cut to its limit');
  });

  test('a client id is base64url, so the server cannot move the kind into it and keep the signature (D-016)', async () => {
    const key = await importChatKey(newChatKeyBytes());
    const keyId = newKeyId();
    const meta: MessageMeta = { conversationId: 4, senderId: alice.id, urgent: false, clientId: 'U', kind: 'sync' };
    const envelope = await encryptMessage(key, keyId, alice.identity.signPrivate, meta, { text: 'Reacted.' });
    const relabeled: MessageMeta = { ...meta, clientId: 'U|kind:sync', kind: 'message' };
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

  test("an agent's message from before R-136 opens with its text, and what only an agent read is dropped", async () => {
    const key = await importChatKey(newChatKeyBytes());
    const meta: MessageMeta = { conversationId: 4, senderId: alice.id, urgent: false, clientId: 'r1' };
    const run = { kind: 'done', request: 42, branch: 'agent/k12-bad-keys', pull: { repo: 'acme/app', number: 9 }, note: 'Two files.' };
    const envelope = await encryptMessage(key, newKeyId(), alice.identity.signPrivate, meta, { text: 'Finished K-12.', run, permit: { kind: 'settled', to: 'q1', outcome: 'denied' } } as MessageContent);
    assert.deepEqual(await decryptContent(key, alice.identity.publicKeys.sign, meta, envelope), { text: 'Finished K-12.' });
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
