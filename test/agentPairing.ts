import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { Api } from '../agent/api.ts';
import { AgentClient } from '../agent/client.ts';
import { createIdentity, keyFingerprint, newPairingCode, pairingId, pairingProof, openPicks, openReplaces, sealPicks } from '../shared/e2ee.ts';
import { type ConversationDTO, type PairingDTO } from '../shared/types.ts';
import { newChatKey, approve } from './agentHelpers.ts';
import type { World } from './agentHelpers.ts';

export default function pairingTests(w: World) {
  test('pairs with its owner through a one-time code, and keeps its keys in a file only its owner can read (R-030)', async () => {
    // The world's own bot paired before any test, so each module runs alone; this one pairs a second.
    const file = path.join(w.home, 'paired.json');
    const code = newPairingCode();
    // However it is pasted, it is the same code.
    assert.equal(await pairingId(code.toUpperCase().replace(/-/g, ' ')), await pairingId(code));
    const pairing = AgentClient.pair(file, w.baseUrl, code, 10);
    const approved = await approve(w.alice, code, 'Paired');
    const bot = await pairing;
    assert.equal(bot.id, approved.id);
    assert.equal(bot.owner, w.alice.id);
    assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
    const saved = JSON.parse(await fs.readFile(file, 'utf8'));
    assert.deepEqual(Object.keys(saved).sort(), ['authKey', 'cookie', 'cursor', 'owner', 'pairing', 'pins', 'secrets', 'server', 'userId', 'username']);
    // The owner's keys came with the code, so they are pinned before any check-in.
    assert.deepEqual(saved.pins, { [w.alice.id]: await keyFingerprint(w.alice.identity.publicKeys) });
    // Alice's board offers the bot, as hers.
    await w.alice.sync();
    assert.equal(w.alice.users.get(bot.id)?.agentOwner, w.alice.id);

    // A code works once.
    const keys = bot.identity.publicKeys;
    const again = { id: await pairingId(code), keys, proof: await pairingProof(code, keys), authKey: 'x'.repeat(43) };
    await assert.rejects(new Api(w.baseUrl).request('POST', '/pairings', again), { status: 409 });
    // An approval that the code does not prove, as from a server that swapped the owner's keys, pairs nothing.
    const other = newPairingCode();
    const forged = AgentClient.pair(path.join(w.home, 'forged.json'), w.baseUrl, other, 10);
    await approve(w.alice, other, 'Forged', await pairingProof(newPairingCode(), keys, { id: w.alice.id, keys: w.alice.identity.publicKeys }));
    await assert.rejects(forged, /does not match the pairing code/);
    // The agent's login key never travels in the clear, except on this machine, whatever its name (K-48).
    assert.throws(() => new Api('http://chat.example.com'), /https/);
    assert.throws(() => new Api('http://localhost.example.com'), /https/);
    for (const local of ['http://localhost:5173', 'http://alice.localhost:5173', 'http://127.0.0.1:3000', 'http://[::1]:3000']) new Api(local);
  });

  test('a pairing carries the sealed picks, within the limits, and the page reads them back', async () => {
    await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'pair:%'");
    const code = newPairingCode();
    const { publicKeys: keys } = await createIdentity();
    const picks = await sealPicks(code, keys, [{ name: 'Codex', signedIn: false }]);
    const half = async (extra: object) => ({ id: await pairingId(newPairingCode()), keys, proof: await pairingProof(code, keys), authKey: 'x'.repeat(43), ...extra });
    for (const bad of ['', 'not base64!', 'a'.repeat(4097), 'short']) {
      await assert.rejects(new Api(w.baseUrl).request('POST', '/pairings', await half({ picks: bad })), { status: 400 }, `picks ${bad.slice(0, 12)}`);
    }
    const input = { ...(await half({ picks })), id: await pairingId(code) };
    await new Api(w.baseUrl).request('POST', '/pairings', input);
    const read = await new Api(w.baseUrl).request<PairingDTO>('GET', `/pairings/${input.id}`);
    assert.deepEqual(await openPicks(code, read.keys, read.picks!), [{ name: 'Codex', signedIn: false }]);
    // A pairing with none, as an agent from before linking files it, reads as before.
    const plain = await half({});
    await new Api(w.baseUrl).request('POST', '/pairings', plain);
    const old = await new Api(w.baseUrl).request<PairingDTO>('GET', `/pairings/${plain.id}`);
    assert.equal(old.picks, undefined);
    assert.equal(old.replaces, undefined);
    for (const bad of ['not base64!', 'a'.repeat(378), 'a'.repeat(380)]) {
      await assert.rejects(new Api(w.baseUrl).request('POST', '/pairings', await half({ replaces: bad })), { status: 400 }, `replaces ${bad.slice(0, 12)}`);
    }
    // The tests after this one pair too, and the limit is per address.
    await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'pair:%'");
  });

  test('a pairing names the account it replaces, and the page reads the same id back (D-093)', async () => {
    const code = newPairingCode();
    const pairing = AgentClient.pair(path.join(w.home, 'replacing.json'), w.baseUrl, code, 10, undefined, w.bot.id);
    // A pairing that fails before it files anything ends the test, where the approval would wait for good.
    await Promise.race([pairing, approve(w.alice, code, 'Replacing')]);
    const read = await w.alice.api.request<PairingDTO>('GET', `/pairings/${await pairingId(code)}`);
    assert.equal(await openReplaces(code, read.keys, read.replaces!), w.bot.id);
    await pairing;
    await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'pair:%'");
  });

  test("a machine paired again names its old account, so its owner's page can remove it (D-236)", async () => {
    const file = path.join(w.home, 'again.json');
    const first = newPairingCode();
    const pairing = AgentClient.pair(file, w.baseUrl, first, 10);
    const old = await approve(w.alice, first, 'Again');
    await pairing;
    const code = newPairingCode();
    const again = AgentClient.pair(file, w.baseUrl, code, 10);
    await approve(w.alice, code, 'Again');
    const read = await w.alice.api.request<PairingDTO>('GET', `/pairings/${await pairingId(code)}`);
    assert.equal(await openReplaces(code, read.keys, read.replaces!), old.id);
    // What the owner's page does once the new account checked in: the old one out.
    assert.notEqual((await again).id, old.id);
    await w.alice.request('DELETE', `/agents/${old.id}`);
    await w.alice.sync();
    assert.deepEqual([w.alice.users.get(old.id)?.deleted, w.alice.users.get(old.id)?.agentOwner], [true, null]);
    // A file from another server names nothing there, and a torn one still pairs.
    for (const text of [JSON.stringify({ ...JSON.parse(await fs.readFile(file, 'utf8')), server: 'https://other.example' }), '{"serv']) {
      await fs.writeFile(file, text);
      const next = newPairingCode();
      const third = AgentClient.pair(file, w.baseUrl, next, 10);
      // A pairing that fails before it files anything ends the test, where the approval would wait for good.
      await Promise.race([third, approve(w.alice, next, 'Elsewhere')]);
      await third;
      assert.equal((await w.alice.api.request<PairingDTO>('GET', `/pairings/${await pairingId(next)}`)).replaces, undefined);
    }
    await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'pair:%'");
  });

  test('reads and answers in a project it was added to', async () => {
    await w.alice.send(w.generalId, { text: 'Hello bot' });

    const heard = await w.bot.sync();
    assert.equal(w.bot.conversations.get(w.generalId)?.projectId, w.projectId);
    assert.deepEqual(
      heard.map((m) => [m.senderId, m.security, m.content?.text]),
      [[w.alice.id, 'encrypted', 'Hello bot']],
    );

    await w.bot.send(w.generalId, { text: 'Hi Alice' });
    assert.deepEqual((await w.alice.sync()).map((m) => [m.senderId, m.content?.text]), [[w.bot.id, 'Hi Alice']]);
    // Its own message, and the overlap of the check-in before, come back as nothing new.
    assert.deepEqual(await w.bot.sync(), []);
  });

  test('never owns a project or group, since it cannot remove, hand back or delete (K-67)', async () => {
    await assert.rejects(w.alice.request('PUT', `/projects/${w.projectId}/owner`, { userId: w.bot.id }), { status: 400 });
    const key = await newChatKey(w.alice, [w.alice.id, w.bot.id]);
    const group = await w.alice.request<ConversationDTO>('POST', '/conversations/group', { title: 'Pair', memberIds: [w.bot.id], key });
    await assert.rejects(w.alice.request('PUT', `/conversations/${group.id}/owner`, { userId: w.bot.id }), { status: 400 });
  });
}
