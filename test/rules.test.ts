import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { describe, test } from 'node:test';
import { MIGRATIONS } from '../server/db.ts';
import {
  createIdentity,
  decryptContent,
  decryptDoc,
  encryptDoc,
  encryptMessage,
  importChatKey,
  importIdentity,
  newChatKeyBytes,
  newKeyId,
  TamperedMessageError,
  toBase64Url,
  type DocMeta,
  type MessageMeta,
} from '../shared/e2ee.ts';
import type { EnvelopeDTO } from '../shared/types.ts';

// One SHA-256 per file under server/migrations/, in order, over the SQL without its comments and
// spacing, so a comment can change and the SQL cannot. A migration that has reached main never changes (D-010):
// each ran once on every database, so an edit, a reorder or a removal fails here. To accept a new
// migration, run the test and append the line it prints. Replace a line only for a migration that
// has not reached main yet.
const FROZEN_MIGRATIONS = [
  'd2372ecfb052c955a548a4885b3fc376c6d42eb156acf23de7545f7d0d8db304',
  'ea10acb5ed675abaa57915eaf12ee33b5150729dbebaa1e2062de045833f28b4',
  '793dabc798731dce29ee909323c95f6240c4f956277c379aa2d94fda3426cff7',
  'b06fdf91bea5e05f34fd45e08a2e20caee90dfacc6fbc3adc3c22faeec5301d3',
  '99c0f48cdbfc37275c063c69c532592692fbcb016933bc4f04adc485e48c4ae2',
  '638aa6201049b05fb106b7a58f96f83874f73b9be7f97e5d28596a3d474e61c9',
  'f030f55bb830d4fead56296bd8c643d3f7eebda60a631d26b738cc5aa435fa7e',
  'bc0b586b4e65c1bbb624a525c27ec381fc293c7e57913499d9c220429d871b80',
  '5902f958a5761c56c0397965e32bf33d598f524c7a13ede7d0c08ca63a8a0f83',
  'b4f68408bdf6636b89bca6c23feb7194e447e57d653c01087b9acb587c0d9e53',
  'ebd6a6d117634f4cd3007a3036e51e26e3af4aa5998d855099c7bb78b707569b',
  'd9a627afb1420268552cbd5f0b69cf1c53b38038b82ae9f12279c4217bc70e43',
  'add55d53e0efa55e539a6b4dc16e7e5530dbca77a63740a174887640aa0801bb',
  'f27790226eea1869dbba18b7db86a05ef5775475f09986a51e1d8e6ceab9c3a0',
  '1f04161d523a8ba3b95af84c6c5325e7a67d3641b0e2e17b7b17b9d934af82f8',
  '6780beadbac296baee0cd93b88657dc4f640d990c47361a09e013fdcc9d0098a',
  'b0d04e939a862e3bda3bcea5cc2894dc387d1dcefc473fa6b8d7f719f709f71a',
  'a80be24d085f7ed4abf275a2d1f85f5859d8baef7d6e8c5a032aca4747fc2de6',
  '39a9fd3cc11af2e86ff954abbaae35153f204f16f9f4a5ab6785e7e985011e9c',
  '0007912531947dcb728020a77515fd43d4624085e316b1de2b80bc21d714278d',
  '0a59618a3d71798ac6ecd6abc5910f32525fb96300e02348705a58714640973b',
  'e078a38a23f08453db9d84dffb5b2516792300262daf568757af35dc8ed059c2',
  '7ee8f033cefa920fde1c10dd7280cd58b35202cc348a75d984208ad244e7cb44',
  '4782e4f4635b79dec52cec4a4b81e4edc8463f56c38b32973c1c7f2ffabcc172',
  'af38373ab924e9e85f9864b5e876e3104a0c72c1441eecec76afcddab0a19e93',
  '780c4663a321488b9404f3926e76c0c62c9351b36b6505489aa82b5a7e667542',
  '2b0ce64120df0d3687ae664d929bd802bd6d7e20f977816a0e99e7a425fbd3f5',
  '04feb91c0e65a5ce71ddaaaf42c836f7e4b6ca3e024b5897e0f9c3ecba3a1aac',
  '66cd731ef4903264160a34482564c4c7eba426ff222da935590c61dd15b86c1c',
];

/** The same field with another value of its kind, as a server could put it. */
const changed = (value: unknown) =>
  typeof value === 'number' ? value + 1 : typeof value === 'boolean' ? !value : value === 'reaction' ? 'sync' : `${value}x`;

// The rules in AGENTS.md "Rules that must hold" that a test can state (D-091). The chat tests
// check rule 4's fingerprint, rule 5 and rule 7, the push payload, the rings tests rule 4's
// stream, and the GitHub tests rule 8, the token.
describe('The rules that must hold', () => {
  test('rule 3: migrations only grow at the end (D-010)', () => {
    const sqlOf = (migration: string) => migration.replace(/--.*$/gm, '').replace(/\s+/g, ' ').trim();
    const hashes = MIGRATIONS.map((migration) => createHash('sha256').update(sqlOf(migration)).digest('hex'));
    assert.ok(hashes.length >= FROZEN_MIGRATIONS.length, 'A migration was removed. A migration that reached main stays.');
    FROZEN_MIGRATIONS.forEach((frozen, i) => {
      assert.equal(
        hashes[i],
        frozen,
        `Migration ${i + 1} changed or moved. A migration that reached main never changes: add a new one at the end. ` +
          `If it has not reached main yet, replace line ${i + 1} of FROZEN_MIGRATIONS in test/rules.test.ts with '${hashes[i]}'.`,
      );
    });
    assert.equal(
      hashes.length,
      FROZEN_MIGRATIONS.length,
      `Migration ${FROZEN_MIGRATIONS.length + 1} is new. Append to FROZEN_MIGRATIONS in test/rules.test.ts: '${hashes[FROZEN_MIGRATIONS.length]}',`,
    );
  });

  test('rule 2: a change to any field the server sends with a sealed message or doc fails its signature (D-016)', async () => {
    const author = await importIdentity(await createIdentity());
    const key = await importChatKey(newChatKeyBytes());
    const keyId = newKeyId();
    // Required, so a new header field fails typecheck until it is listed here and so checked.
    const message: Required<MessageMeta> = { conversationId: 4, senderId: 7, urgent: true, clientId: 'c1', kind: 'reaction' };
    const doc: Required<DocMeta> = { conversationId: 4, authorId: 7, docId: 'd1', section: 's1' };
    const sign = author.publicKeys.sign;
    const sealed = [
      { meta: message, envelope: await encryptMessage(key, keyId, author.signPrivate, message, 'Hi'), opens: (m: object, e: EnvelopeDTO) => decryptContent(key, sign, m as MessageMeta, e) },
      { meta: doc, envelope: await encryptDoc(key, keyId, author.signPrivate, doc, { text: 'Hi' }), opens: (m: object, e: EnvelopeDTO) => decryptDoc(key, sign, m as DocMeta, e) },
    ];
    for (const { meta, envelope, opens } of sealed) {
      assert.equal((await opens(meta, envelope)).text, 'Hi');
      for (const [field, value] of Object.entries(meta)) {
        await assert.rejects(opens({ ...meta, [field]: changed(value) }, envelope), TamperedMessageError, `${field} is not signed`);
      }
      const iv = toBase64Url(new Uint8Array(12));
      for (const swap of [{ kid: newKeyId() }, { iv }, { ct: envelope.ct.slice(1) + envelope.ct[0] }]) {
        await assert.rejects(opens(meta, { ...envelope, ...swap }), TamperedMessageError, `${Object.keys(swap)[0]} is not signed`);
      }
    }
  });

  test('rule 6: query strings are read with the WHATWG URL API, never req.query (D-012)', async () => {
    const hits: string[] = [];
    for (const dir of ['server']) {
      const root = new URL(`../${dir}/`, import.meta.url);
      for (const name of (await readdir(root, { recursive: true })).filter((n) => n.endsWith('.ts'))) {
        const lines = (await readFile(new URL(name, root), 'utf8')).split('\n');
        lines.forEach((line, i) => {
          // Comments may say "req.query" to explain why it is not used.
          if (/\breq\.query\b/.test(line) && !/^\s*(\/\/|\/?\*)/.test(line)) hits.push(`${dir}/${name}:${i + 1}`);
        });
      }
    }
    assert.deepEqual(hits, [], 'reads req.query; use queryOf or the WHATWG URL API (D-012)');
  });
});
