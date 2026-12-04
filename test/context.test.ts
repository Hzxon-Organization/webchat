// A team's context library (R-091, D-197): what an entry may hold, how its files travel in one
// upload, and which version of a skill an agent loads.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { libraryOf, pack, readEntry, unpack, type ContextEntry } from '../shared/context.ts';
import { createIdentity, decryptDoc, encryptDoc, importChatKey, importIdentity, newKeyId, randomBytes, readPrompt } from '../shared/e2ee.ts';

const bundle = (size: number) => ({ id: 'a'.repeat(22), key: 'k'.repeat(43), size });
const skill = (body = 'v1'): ContextEntry => ({ name: 'report', skill: true, bundle: bundle(8 + body.length), files: [{ path: 'SKILL.md', size: 8 }, { path: 'ref/x.md', size: body.length }] });

test('an entry keeps only relative paths that stay in its folder, whose sizes add up', () => {
  assert.deepEqual(readEntry(skill()), skill());
  for (const path of ['../x', '/etc/passwd', 'a//b', 'a/./b', 'C:/x', 'a\\b', 'a\nb', 'x'.repeat(201)]) {
    assert.equal(readEntry({ ...skill(), files: [{ path: 'SKILL.md', size: 8 }, { path, size: 2 }] }), undefined, path);
  }
  assert.equal(readEntry({ ...skill(), name: 'a/b' }), undefined, 'a name is one part');
  assert.equal(readEntry({ ...skill(), bundle: bundle(99) }), undefined, 'sizes must add up to the upload');
  assert.equal(readEntry({ ...skill(), files: [{ path: 'README.md', size: 8 }, { path: 'ref/x.md', size: 2 }] }), undefined, 'a skill has a SKILL.md at its top');
  assert.equal(readEntry({ ...skill(), files: [{ path: 'SKILL.md', size: 5 }, { path: 'SKILL.md', size: 5 }] }), undefined, 'each path once');
});

test("an entry's files travel back to back in one upload and come apart again", () => {
  const files = [new TextEncoder().encode('# Skill'), new Uint8Array([0, 1, 2])];
  const entry: ContextEntry = { name: 'x', bundle: bundle(10), files: [{ path: 'SKILL.md', size: 7 }, { path: 'a.bin', size: 3 }] };
  const parts = unpack(entry, pack(files.map((data) => ({ data }))));
  assert.deepEqual(parts.map((p) => [p.path, [...p.data]]), [['SKILL.md', [...files[0]!]], ['a.bin', [0, 1, 2]]]);
  assert.throws(() => unpack(entry, new Uint8Array(9)), /did not download whole/);
});

test("a skill loads in the owner's approved version, and a teammate's change waits without touching it", () => {
  const [owner, mate] = [1, 2];
  let id = 0;
  const rev = (section: string, authorId: number, content: object | null) => ({ revision: { id: ++id, section, authorId }, content });
  const v1 = { ...skill('v1'), approved: true as const };
  const v2 = skill('v22');
  // The owner's own upload is approved as it goes in.
  assert.deepEqual(libraryOf([rev('s', owner, { entry: v1 })], owner), [{ id: 's', newest: v1, by: owner, approved: v1 }]);
  // A teammate's change waits; agents keep v1.
  const waiting = [rev('s', owner, { entry: v1 }), rev('s', mate, { entry: v2 })];
  assert.deepEqual(libraryOf(waiting, owner), [{ id: 's', newest: v2, by: mate, approved: v1 }]);
  // A teammate cannot approve: their flag counts for nothing.
  assert.equal(libraryOf([rev('t', mate, { entry: { ...v2, approved: true } })], owner)[0]!.approved, undefined);
  // The owner approves, and it loads.
  const approved = { ...v2, approved: true as const };
  assert.deepEqual(libraryOf([...waiting, rev('s', owner, { entry: approved })], owner)[0]!.approved, approved);
  // A removal by anyone takes the entry out for everyone; a file needs no approval.
  assert.deepEqual(libraryOf([...waiting, rev('s', mate, { text: '', removed: true })], owner), []);
  const file = { name: 'rubric.pdf', bundle: bundle(4), files: [{ path: 'rubric.pdf', size: 4 }] };
  assert.deepEqual(libraryOf([rev('f', mate, { entry: file }), rev('title', mate, { text: 'Context' })], owner), [{ id: 'f', newest: file, by: mate }]);
});

test('the library mark and an entry come through sealing, and an entry with a bad path is dropped', async () => {
  const alice = await importIdentity(await createIdentity());
  const key = await importChatKey(randomBytes(32));
  const kid = newKeyId();
  const meta = { conversationId: 1, authorId: 2, docId: 'd', section: 's' };
  const content = { text: 'report', entry: skill() };
  assert.deepEqual(await decryptDoc(key, alice.publicKeys.sign, meta, await encryptDoc(key, kid, alice.signPrivate, meta, content)), content);
  const title = { text: 'Context', context: true as const };
  assert.deepEqual(await decryptDoc(key, alice.publicKeys.sign, meta, await encryptDoc(key, kid, alice.signPrivate, meta, title)), title);
  const bad = { text: 'x', entry: { ...skill(), files: [{ path: '../../.ssh/config', size: 10 }] } };
  assert.equal((await decryptDoc(key, alice.publicKeys.sign, meta, await encryptDoc(key, kid, alice.signPrivate, meta, bad))).entry, undefined);
});

test("a prompt names the ticked skills by their section ids, and drops anything else", () => {
  const prompt = readPrompt({ kind: 'prompt', sentAt: 1, project: 3, skills: ['abcdefghijk', '../x', 7, 'short'] });
  assert.deepEqual(prompt && 'skills' in prompt && prompt.skills, ['abcdefghijk']);
});
