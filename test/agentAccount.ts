import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { ApiError } from '../agent/api.ts';
import { claudeHarness } from '../agent/claude.ts';
import { AgentClient, type AccountFile } from '../agent/client.ts';
import type { Conversation, Conversations } from '../agent/conversations.ts';
import { Plugin } from '../agent/plugin.ts';
import { freeLock } from '../agent/pluginFiles.ts';
import { openDb, toUserDTO } from '../server/db.ts';
import { chatKeyId, createIdentity, decryptMessage, encryptMessage, importChatKey, importIdentity, linkChatKey, newChatKeyBytes, newKeyId, newPairingCode, openChatKeyBytes, wrapChatKey } from '../shared/e2ee.ts';
import type { BootstrapDTO, MessageDTO, SendMessageInput, SyncResponse } from '../shared/types.ts';
import { KDF_ROUNDS, PASSWORD, approve, newChatKey, waitFor, wrapFor } from './agentHelpers.ts';
import type { World } from './agentHelpers.ts';

export default function accountTests(w: World) {
  test('goes when its owner deletes their account (R-030)', async () => {
    const dave = await AgentClient.signUp(path.join(w.home, 'dave.json'), { server: w.baseUrl, username: 'dave', password: PASSWORD, kdfIterations: KDF_ROUNDS }, 'Dave', 'friends-only');
    const code = newPairingCode();
    const pairing = AgentClient.pair(path.join(w.home, 'dave-agent.json'), w.baseUrl, code, 10);
    const agent = await approve(dave, code, 'Dave agent');
    await pairing;
    await dave.request('DELETE', '/auth/account');
    await w.alice.sync();
    assert.equal(w.alice.users.get(dave.id)?.deleted, true);
    assert.equal(w.alice.users.get(agent.id)?.deleted, true, 'nobody else may hand it cards');
  });

  test('is removed by its owner, and by nobody else (R-033)', async () => {
    const code = newPairingCode();
    const pairing = AgentClient.pair(path.join(w.home, 'spare.json'), w.baseUrl, code, 10);
    const spare = await approve(w.alice, code, 'Spare');
    const agent = await pairing;
    await assert.rejects(w.carol.request('DELETE', `/agents/${spare.id}`), { status: 404 });
    await w.alice.request('DELETE', `/agents/${spare.id}`);
    await w.alice.sync();
    assert.deepEqual([w.alice.users.get(spare.id)?.deleted, w.alice.users.get(spare.id)?.agentOwner], [true, null], 'no menu offers it');
    await assert.rejects(agent.sync(), { status: 401 });
    await assert.rejects(w.alice.request('DELETE', `/agents/${spare.id}`), { status: 404 });
  });

  test('a removed agent stops serving and says so, rather than restart and use up the sign-in limit', async () => {
    const dataDir = path.join(w.home, 'removed', 'laptop');
    const chats = path.join(dataDir, 'laptop', 'conversations.json');
    const waits = { id: 'w1', at: Date.now(), sentAt: Date.now(), text: 'Go on' };
    const kept = async () => (JSON.parse(await fs.readFile(chats, 'utf8')) as Conversation[]).map((c) => [c.root, c.waits]);
    await fs.mkdir(path.dirname(chats), { recursive: true });
    await fs.writeFile(chats, JSON.stringify([{ root: 'p1', chat: 1, session: 's1', answered: true, last: Date.now(), waits }]));
    const code = newPairingCode();
    const plugin = new Plugin({ harnesses: [claudeHarness('', dataDir)], cloneRoot: path.join(w.home, 'WebChat'), dataDir, code: `${w.baseUrl}#${code}` });
    const starting = plugin.start();
    const agent = await approve(w.alice, code, 'Removed');
    assert.equal(await starting, true);
    assert.deepEqual(await kept(), [['p1', undefined]], 'a new account starts no message that waited for the one before it');
    const { conversations } = plugin as unknown as { conversations: Conversations };
    conversations.find('p1', 1)!.waits = waits;
    await conversations.save();
    await w.alice.request('DELETE', `/agents/${agent.id}`);
    freeLock(path.join(dataDir, 'watch.lock'));
    const tasks = path.join(dataDir, 'laptop', 'schedules.json');
    await fs.writeFile(tasks, '{}');
    await plugin.serve();
    assert.match(plugin.problem, /setup/);
    await assert.rejects(fs.access(tasks), 'the words of its scheduled tasks go with it');
    assert.deepEqual(await kept(), [['p1', undefined]], 'and so does the message that waited');
  });

  test('reads a message once when two pages of one check-in hold it', async () => {
    await w.bot.sync();
    await w.alice.send(w.generalId, { text: 'Once' });
    const { request } = w.bot;
    let pages = 0;
    w.bot.request = async <T>(method: string, route: string, body?: unknown) => {
      const answer = await request.call(w.bot, method, route, body);
      return (route === '/sync' && pages++ === 0 ? { ...(answer as object), more: true, stamp: '' } : answer) as T;
    };
    try {
      assert.deepEqual((await w.bot.sync()).map((m) => m.content?.text), ['Once']);
      assert.equal(pages, 2);
    } finally {
      w.bot.request = request;
    }
  });

  test('keeps the messages of a page when the next page of the check-in fails, and hands each over once (K-415)', async () => {
    await w.bot.sync();
    const sent = await w.alice.send(w.generalId, { text: 'Stop' });
    await w.instance.sql.query('UPDATE webchat.messages SET created_at = created_at - 60000 WHERE id = $1', [sent.id]);
    const { request } = w.bot;
    let pages = 0;
    w.bot.request = async <T>(method: string, route: string, body?: unknown) => {
      if (route === '/sync' && ++pages === 2) throw new ApiError(0, 'Cannot reach the server.');
      const answer = (await request.call(w.bot, method, route, body)) as SyncResponse;
      return (route === '/sync' && pages === 1 ? { ...answer, more: true, stamp: answer.stamp.split('.')[0] } : answer) as T;
    };
    const texts = async () => (await w.bot.sync()).map((m) => m.content?.text);
    try {
      assert.deepEqual(await texts(), ['Stop'], 'at once, since a Stop needs no server to act on');
      assert.deepEqual([pages, await texts()], [2, []]);
    } finally {
      w.bot.request = request;
    }
  });

  test('counts an agent online for 2 minutes after its check-in, a person for 1, on the page and in the sync fingerprint (R-066)', async () => {
    const db = await openDb(w.instance.sql);
    const seen = (id: number, ms: number) => w.instance.sql.query('UPDATE webchat.users SET last_active_at = $2 WHERE id = $1', [id, Date.now() - ms]);
    const parts = async () => (await db.stamp(w.alice.id)).split('.');
    const onlineIds = async () => ((await parts())[9] ?? '').split(',');
    const dto = async (id: number) => toUserDTO((await db.listUsers(w.alice.id)).find((row) => row.id === id)!);
    await w.instance.sql.query(`INSERT INTO webchat.agent_repos (user_id, repo, last_seen, protocol) VALUES ($1, 'acme/window', $2, 5)`, [w.bot.id, Date.now() - 90_000]);
    try {
      await seen(w.alice.id, 90_000);
      await seen(w.bot.id, 90_000);
      assert.deepEqual([(await dto(w.alice.id)).online, (await dto(w.bot.id)).online, (await dto(w.bot.id)).agentRepos[0]?.online], [false, true, true]);
      assert.deepEqual([(await onlineIds()).includes(String(w.alice.id)), (await onlineIds()).includes(String(w.bot.id))], [false, true]);
      const before = (await parts())[11];
      await seen(w.bot.id, 150_000);
      await w.instance.sql.query(`UPDATE webchat.agent_repos SET last_seen = $2 WHERE user_id = $1 AND repo = 'acme/window'`, [w.bot.id, Date.now() - 150_000]);
      assert.deepEqual([(await dto(w.bot.id)).online, (await dto(w.bot.id)).agentRepos[0]?.online], [false, false]);
      assert.equal((await onlineIds()).includes(String(w.bot.id)), false);
      assert.notEqual((await parts())[11], before, 'the page learns when a folder goes offline');
    } finally {
      await w.instance.sql.query(`DELETE FROM webchat.agent_repos WHERE repo = 'acme/window'`);
      await w.alice.sync();
    }
  });

  test("only an agent's owner learns which repositories it has a folder for (K-451)", async () => {
    const repos = async (client: AgentClient) => (await client.request<BootstrapDTO>('GET', '/bootstrap')).users.find((u) => u.id === w.bot.id)!.agentRepos.map((r) => r.repo);
    const stamps = async () => [await db.stamp(w.alice.id), await db.stamp(w.carol.id)];
    const db = await openDb(w.instance.sql);
    const add = (repo: string) => w.instance.sql.query(`INSERT INTO webchat.agent_repos (user_id, repo, last_seen, protocol) VALUES ($1, $2, $3, 5)`, [w.bot.id, repo, Date.now()]);
    try {
      await add('acme/secret');
      assert.ok((await repos(w.alice)).includes('acme/secret'));
      assert.deepEqual(await repos(w.carol), []);
      const synced = await w.carol.request<SyncResponse>('POST', '/sync', { cursor: 0, stamp: '' });
      assert.ok(!JSON.stringify(synced).includes('acme/secret'));
      const before = await stamps();
      await add('acme/other');
      const now = await stamps();
      assert.deepEqual([now[0] === before[0], now[1] === before[1]], [false, true], 'nor does the fingerprint tell anyone else that they changed');
    } finally {
      await w.instance.sql.query(`DELETE FROM webchat.agent_repos WHERE repo IN ('acme/secret', 'acme/other')`);
      await w.alice.sync();
    }
  });

  test('a folder the agent names while a page loads the people reaches the page at its next check-in (K-70)', async () => {
    await w.alice.sync();
    const query = w.instance.sql.query;
    w.instance.sql.query = async function <T>(this: unknown, text: string, params?: unknown[]) {
      const rows = await query.call(w.instance.sql, text, params);
      if (text.includes('FROM webchat.agent_repos r WHERE r.user_id = u.id')) {
        w.instance.sql.query = query;
        await query.call(w.instance.sql, `INSERT INTO webchat.agent_repos (user_id, repo, last_seen, protocol) VALUES ($1, 'acme/late', $2, 5)`, [w.bot.id, Date.now()]);
      }
      return rows as T[];
    };
    const seat = () => w.alice.users.get(w.bot.id)?.agentRepos.find((s) => s.repo === 'acme/late');
    try {
      await w.instance.sql.query(`UPDATE webchat.users SET last_active_at = $2 WHERE id = $1`, [w.bot.id, Date.now()]);
      await w.alice.sync();
      assert.equal(w.instance.sql.query, query, 'the agent checked in while the answer was built');
      await w.alice.sync();
      assert.equal(seat()?.online, true, 'the page shows the folder Ready without a reload');
    } finally {
      w.instance.sql.query = query;
      await w.instance.sql.query(`DELETE FROM webchat.agent_repos WHERE repo = 'acme/late'`);
      await w.alice.sync();
    }
  });

  const ownerWithAgent = async (name: string) => {
    const owner = await AgentClient.signUp(path.join(w.home, `${name}.json`), { server: w.baseUrl, username: name, password: PASSWORD, kdfIterations: KDF_ROUNDS }, name, 'friends-only');
    const code = newPairingCode();
    const pairing = AgentClient.pair(path.join(w.home, `${name}-agent.json`), w.baseUrl, code, 10);
    await approve(owner, code, `${name} agent`);
    await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'pair:%'");
    const agent = await pairing;
    await owner.sync();
    return { owner, agent };
  };
  async function newKeyFrom(maker: AgentClient, chat: number, holdsLast = true, old = false) {
    await maker.sync();
    const [raw, { type, keyId: last, myKey, members }] = [newChatKeyBytes(), maker.conversations.get(chat)!];
    const keyId = old ? newKeyId() : await chatKeyId(raw, type, members.map((m) => m.userId));
    const wrappedKeys = await wrapFor(maker, members.map((m) => m.userId), raw, keyId, chat);
    if (!last) await maker.request('POST', `/conversations/${chat}/key`, { keyId, wrappedKeys });
    else {
      const held = holdsLast ? (await openChatKeyBytes(myKey!, maker, { id: myKey!.wrappedBy, dh: maker.keysOf(myKey!.wrappedBy)!.dh }, last, chat)).raw : newChatKeyBytes();
      await maker.request('PUT', `/conversations/${chat}/key`, { keyId, wrappedKeys, link: { previousKeyId: last, ...(await linkChatKey(await importChatKey(raw), keyId, chat, held, last)) } });
    }
    return raw;
  }
  async function saysUnder(raw: Uint8Array<ArrayBuffer>, agent: AgentClient, chat: number, text: string) {
    await agent.sync();
    const sent = await agent.send(chat, { text }).catch(() => null);
    await agent['written'];
    const meta = sent && { conversationId: chat, senderId: agent.id, urgent: false, clientId: sent.clientId ?? '', kind: sent.kind };
    return meta && decryptMessage(await importChatKey(raw), agent.identity.publicKeys.sign, meta, sent.envelope!).catch(() => null);
  }

  test("an account the database adds to an owner's chat with their agent reads nothing the agent sends there (K-134)", async () => {
    const { owner, agent } = await ownerWithAgent('heidi');
    const { id: chat } = await owner.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(owner, [owner.id, agent.id], 'direct') });
    await w.instance.sql.query('INSERT INTO webchat.members (conversation_id, user_id, joined_at) VALUES ($1, $2, 0)', [chat, w.carol.id]);
    assert.equal(await saysUnder(await newKeyFrom(w.carol, chat, false), agent, chat, 'Run output'), null);
  });

  for (const kind of ['group', 'channel'] as const) {
    const start = async (name: string) => {
      const { owner, agent } = await ownerWithAgent(name);
      const key = await newChatKey(owner, [owner.id, agent.id]);
      const made = await owner.request<{ id: number; project: { id: number }; channel: { id: number } }>('POST', kind === 'group' ? '/conversations/group' : '/projects', { title: 'Study', name: 'Study', memberIds: [agent.id], key });
      const chat = kind === 'group' ? made.id : made.channel.id;
      const { sql } = w.instance;
      const list = async (id: number) => {
        await sql.query('INSERT INTO webchat.members (conversation_id, user_id, joined_at) VALUES ($1, $2, 1)', [chat, id]);
        if (kind === 'channel') await sql.query('INSERT INTO webchat.project_members (project_id, user_id, added_by, joined_at) VALUES ($1, $2, $2, 0)', [made.project.id, id]);
      };
      const unlist = async (id: number) => {
        await sql.query('DELETE FROM webchat.members WHERE conversation_id = $1 AND user_id = $2', [chat, id]);
        if (kind === 'channel') await sql.query('DELETE FROM webchat.project_members WHERE project_id = $1 AND user_id = $2', [made.project.id, id]);
      };
      const restarted = () => AgentClient.load(path.join(w.home, `${name}-agent.json`));
      return { owner, agent, chat, list, unlist, restarted };
    };

    test(`the agent does not go back to an earlier key of its owner in a ${kind} (K-229)`, async () => {
      const { owner, agent, chat, restarted } = await start(`quinn.${kind}`);
      const { sql } = w.instance;
      const earlier = await newKeyFrom(owner, chat);
      assert.equal(await saysUnder(earlier, agent, chat, 'One'), 'One');
      const { keyId, myKey } = agent.conversations.get(chat)!;
      const latest = await newKeyFrom(owner, chat);
      await sql.query('DELETE FROM webchat.key_links WHERE conversation_id = $1', [chat]);
      assert.equal(await saysUnder(latest, agent, chat, 'Two'), 'Two');
      await sql.query('UPDATE webchat.conversations SET key_id = $2 WHERE id = $1', [chat, keyId]);
      await sql.query('UPDATE webchat.conversation_keys SET iv = $3, wrapped = $4 WHERE conversation_id = $1 AND user_id = $2', [chat, agent.id, myKey!.iv, myKey!.data]);
      assert.equal(await saysUnder(earlier, agent, chat, 'Three'), null);
      assert.equal(await saysUnder(earlier, await restarted(), chat, 'Three'), null);
    });

    test(`the agent takes only a next key that follows the last in a direct chat the server now calls a ${kind} (K-229)`, async () => {
      const { owner, agent } = await ownerWithAgent(`rosa.${kind}`);
      const { sql } = w.instance;
      const { id: chat } = await owner.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(owner, [owner.id, agent.id], 'direct') });
      await agent.sync();
      const { project } = await owner.request<{ project: { id: number } }>('POST', '/projects', { name: 'Study', memberIds: [agent.id, w.carol.id], key: await newChatKey(owner, [owner.id, agent.id, w.carol.id]) });
      await sql.query("UPDATE webchat.conversations SET type = $2, title = 'Rosa', direct_key = NULL, project_id = $3 WHERE id = $1", [chat, kind, kind === 'channel' ? project.id : null]);
      await sql.query('INSERT INTO webchat.members (conversation_id, user_id, joined_at) VALUES ($1, $2, 0)', [chat, w.carol.id]);
      assert.equal(await saysUnder(await newKeyFrom(w.carol, chat, false), agent, chat, 'Run output'), null);
    });

    test(`the agent seals nothing in a ${kind} with a next key whose maker did not hold the last one, until its owner makes one (K-229)`, async () => {
      const { owner, agent, chat, list, unlist, restarted } = await start(`nora.${kind}`);
      await agent.sync();
      await list(w.carol.id);
      const theirs = await newKeyFrom(w.carol, chat, false);
      assert.equal(await saysUnder(theirs, agent, chat, 'Run output'), null);
      await unlist(w.carol.id);
      assert.equal(await saysUnder(theirs, agent, chat, 'Run output'), null);
      assert.equal(await saysUnder(theirs, await restarted(), chat, 'Run output'), null);
      assert.equal(await saysUnder(await newKeyFrom(owner, chat), await restarted(), chat, 'Run output'), 'Run output');
    });

    test(`the agent takes a first key in a ${kind} only from someone it saw there without one (K-229)`, async () => {
      const { owner, agent, chat, list, restarted } = await start(`omar.${kind}`);
      await w.instance.sql.query('UPDATE webchat.conversations SET key_id = NULL WHERE id = $1', [chat]);
      await w.instance.sql.query('DELETE FROM webchat.conversation_keys WHERE conversation_id = $1', [chat]);
      await agent.sync();
      await list(w.carol.id);
      await agent.sync();
      assert.equal(await saysUnder(await newKeyFrom(w.carol, chat), await restarted(), chat, 'Run output'), null);
      assert.equal(await saysUnder(await newKeyFrom(owner, chat), agent, chat, 'Run output'), 'Run output');
    });

    test(`the agent goes on in a ${kind} through each new key of a member, also after it was off (K-229)`, async () => {
      const { owner, agent, chat, list, unlist, restarted } = await start(`pia.${kind}`);
      assert.equal(await saysUnder(await newKeyFrom(owner, chat), agent, chat, 'One'), 'One');
      await list(w.carol.id);
      await newKeyFrom(owner, chat);
      await newKeyFrom(w.carol, chat);
      await unlist(w.carol.id);
      assert.equal(await saysUnder(await newKeyFrom(owner, chat), await restarted(), chat, 'Two'), 'Two');
    });

    test(`the agent waits in a ${kind} for a new key once someone who had the last one is no longer listed, also after a restart (K-361)`, async () => {
      const { owner, agent, chat, list, unlist, restarted } = await start(`vera.${kind}`);
      await list(w.carol.id);
      const last = await newKeyFrom(owner, chat);
      assert.equal(await saysUnder(last, agent, chat, 'One'), 'One');
      await unlist(w.carol.id);
      assert.equal(await saysUnder(last, agent, chat, 'Two'), null);
      assert.equal(await saysUnder(last, await restarted(), chat, 'Two'), null);
      assert.equal(await saysUnder(await newKeyFrom(owner, chat), await restarted(), chat, 'Three'), 'Three');
    });

    test(`the agent sends nothing in a ${kind} the server calls something else, until it is itself again, also after a restart (K-247)`, async () => {
      const { owner, agent, chat, restarted } = await start(`tess.${kind}`);
      const { sql } = w.instance;
      const raw = await newKeyFrom(owner, chat);
      const says = async (text: string) => [await saysUnder(raw, agent, chat, text), await saysUnder(raw, await restarted(), chat, text)];
      assert.deepEqual(await says('One'), ['One', 'One']);
      const { project } = await owner.request<{ project: { id: number } }>('POST', '/projects', { name: 'Other', memberIds: [agent.id], key: await newChatKey(owner, [owner.id, agent.id]) });
      const call = (type: string, title: string | null, team: number | null) =>
        sql.query('UPDATE webchat.conversations SET type = $2, title = $3, project_id = $4 WHERE id = $1', [chat, type, title, team]);
      const { type, title, projectId } = agent.conversations.get(chat)!;
      for (const [other, name, team] of [['direct', null, null], ['channel', 'other', project.id], ...(kind === 'channel' ? [['group', 'Other', null] as const] : [])] as const) {
        await call(other, name, team);
        assert.deepEqual(await says('Two'), [null, null], other);
      }
      await call(type, title, projectId);
      await owner.sync();
      await owner.send(chat, { text: 'Go on' });
      assert.deepEqual(await says('Three'), ['Three', 'Three']);
    });
  }

  test('the agent goes on in a direct chat it knows with its last key, takes the next kind from its owner and never goes back (K-315)', async () => {
    const { owner, agent } = await ownerWithAgent('wendy');
    const { sql } = w.instance;
    const { id: chat } = await owner.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(owner, [owner.id, agent.id]) });
    const old = await newKeyFrom(owner, chat, true, true);
    const file = path.join(w.home, 'wendy-agent.json');
    const { chats: _, ...before } = JSON.parse(await fs.readFile(file, 'utf8')) as AccountFile;
    assert.equal(await saysUnder(old, agent, chat, 'One'), null, 'an agent that keeps records takes no such key');
    await fs.writeFile(file, JSON.stringify(before));
    const updated = () => AgentClient.load(file);
    assert.equal(await saysUnder(old, await updated(), chat, 'Two'), 'Two');
    assert.equal(await saysUnder(old, await updated(), chat, 'Three'), 'Three');
    const { keyId, myKey } = agent.conversations.get(chat)!;
    assert.equal(await saysUnder(await newKeyFrom(owner, chat, true, true), await updated(), chat, 'Four'), null);
    assert.equal(await saysUnder(await newKeyFrom(owner, chat), await updated(), chat, 'Five'), 'Five');
    await sql.query('DELETE FROM webchat.key_links WHERE conversation_id = $1', [chat]);
    await sql.query('UPDATE webchat.conversations SET key_id = $2 WHERE id = $1', [chat, keyId]);
    await sql.query('UPDATE webchat.conversation_keys SET iv = $3, wrapped = $4 WHERE conversation_id = $1 AND user_id = $2', [chat, agent.id, myKey!.iv, myKey!.data]);
    assert.equal(await saysUnder(old, await updated(), chat, 'Six'), null);
  });

  for (const [kind, old] of [['group', false], ['group', true], ['channel', false], ['channel', true]] as const) {
    test(`the agent sends in a direct chat new to it only under a key for its two people, never one for a ${kind}${old ? ' from before keys named their kind' : ''} (K-315)`, async () => {
      const { owner, agent } = await ownerWithAgent(`yara.${kind}.${old}`);
      const { sql } = w.instance;
      const key = await newChatKey(owner, [owner.id, agent.id, w.carol.id]);
      const made = await owner.request<{ id: number; channel: { id: number } }>('POST', kind === 'group' ? '/conversations/group' : '/projects', { title: 'Study', name: 'Study', memberIds: [agent.id, w.carol.id], key });
      const chat = kind === 'group' ? made.id : made.channel.id;
      const raw = await newKeyFrom(owner, chat, true, old);
      await sql.query("UPDATE webchat.conversations SET type = 'direct', title = NULL, project_id = NULL WHERE id = $1", [chat]);
      await sql.query('DELETE FROM webchat.members WHERE conversation_id = $1 AND user_id = $2', [chat, w.carol.id]);
      assert.equal(await saysUnder(raw, agent, chat, 'Run output'), null);
      assert.equal(await saysUnder(await newKeyFrom(owner, chat), agent, chat, 'Run output'), 'Run output');
    });
  }

  test("a report the agent sends while its owner's page makes a new key arrives under that key (K-315)", async () => {
    const { owner, agent } = await ownerWithAgent('zora');
    const { id: chat } = await owner.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(owner, [owner.id, agent.id], 'direct') });
    await agent.sync();
    await newKeyFrom(owner, chat);
    await owner.send(chat, { text: 'Go on' });
    await agent.send(chat, { text: 'Done' });
    assert.deepEqual((await owner.sync()).map((m) => m.content?.text), ['Done']);
    assert.deepEqual((await agent.sync()).map((m) => m.content?.text), ['Go on'], 'and the agent misses no message');
  });

  test('the agent goes on from an account file with no record of what each chat is, and then keeps one (K-247)', async () => {
    const { owner, agent } = await ownerWithAgent('ursula');
    const { id: chat } = await owner.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(owner, [owner.id, agent.id], 'direct') });
    const raw = await newKeyFrom(owner, chat);
    await agent.sync();
    const file = path.join(w.home, 'ursula-agent.json');
    const { chats, ...before } = JSON.parse(await fs.readFile(file, 'utf8')) as AccountFile;
    assert.deepEqual(chats, { [chat]: JSON.stringify(['direct', null, owner.id, agent.id]) });
    await fs.writeFile(file, JSON.stringify(before));
    assert.equal(await saysUnder(raw, await AgentClient.load(file), chat, 'Run output'), 'Run output');
    assert.deepEqual((JSON.parse(await fs.readFile(file, 'utf8')) as AccountFile).chats, chats);
  });

  test('a save of the account file that stops partway leaves the last one whole, and only its owner can read either (K-271)', async (t) => {
    const { agent } = await ownerWithAgent('xander');
    await agent.sync();
    const file = path.join(w.home, 'xander-agent.json');
    const last = await fs.readFile(file, 'utf8');
    const { writeFile } = fs;
    const modes: number[] = [];
    const stopped = t.mock.method(fs, 'writeFile', async (to: string, text: string, options: object) => {
      await writeFile(to, text.slice(0, text.length / 2), options);
      modes.push((await fs.stat(to)).mode & 0o777);
      throw new Error('Stopped.');
    });
    await assert.rejects(agent.saveRunning([]), /Stopped/);
    stopped.mock.restore();
    assert.deepEqual([await fs.readFile(file, 'utf8'), modes], [last, [0o600]]);
    const restarted = await AgentClient.load(file);
    await Promise.all([1, 2, 3].flatMap((message) => [agent, restarted].map((client) => client.saveRunning([{ message, conversation: 1, card: 'K-1' }]))));
    const saved = JSON.parse(await fs.readFile(file, 'utf8')) as AccountFile;
    assert.deepEqual([saved.running?.[0]?.message, saved.pins, (await fs.stat(file)).mode & 0o777], [3, (JSON.parse(last) as AccountFile).pins, 0o600]);
  });

  test('a copy of the account never replaces a file the agent cannot open (K-271)', async () => {
    const file = path.join(w.home, 'copy', 'account.json');
    await w.bot.copyTo(file);
    const last = await fs.readFile(file, 'utf8');
    await fs.chmod(file, 0);
    await assert.rejects(w.bot.copyTo(file), { code: 'EACCES' });
    await fs.chmod(file, 0o600);
    assert.equal(await fs.readFile(file, 'utf8'), last);
  });

  test('a save waits while another program has the account file open (K-271)', async (t) => {
    const file = path.join(w.home, 'busy.json');
    const copy = await w.bot.copyTo(file);
    const { rename } = fs;
    const renamed = t.mock.method(fs, 'rename', async (from: string, to: string) => {
      if (renamed.mock.callCount() < 2) throw Object.assign(new Error('Busy.'), { code: 'EPERM' });
      return rename(from, to);
    });
    const running = [{ message: 1, conversation: 1, card: 'K-1' }];
    await copy.saveRunning(running);
    assert.deepEqual((JSON.parse(await fs.readFile(file, 'utf8')) as AccountFile).running, running);
  });

  const laptop = async (name: string) => {
    const dataDir = path.join(w.home, name);
    const [pairedFile, file] = [path.join(dataDir, 'account.json'), path.join(dataDir, 'laptop', 'account.json')];
    const start = (code = '') => {
      freeLock(path.join(dataDir, 'watch.lock'));
      const plugin = new Plugin({ harnesses: [], cloneRoot: path.join(w.home, 'WebChat'), dataDir, code: code && `${w.baseUrl}#${code}` });
      return { plugin, started: plugin.start() };
    };
    const pair = async () => {
      await w.instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'pair:%'");
      const code = newPairingCode();
      const { plugin, started } = start(code);
      const { id } = await approve(w.alice, code, name);
      assert.deepEqual([await started, plugin.client?.id], [true, id]);
      return plugin.client!;
    };
    const agent = await pair();
    await w.alice.sync();
    await w.alice.request('POST', '/conversations/group', { title: name, memberIds: [agent.id, w.carol.id], key: await newChatKey(w.alice, [w.alice.id, agent.id, w.carol.id]) });
    await agent.sync();
    const read = async (from = file) => JSON.parse(await fs.readFile(from, 'utf8')) as AccountFile;
    const known = async () => (({ userId, pins, chats, taken }) => ({ userId, pins, chats, taken }))(await read());
    const forgetMark = async () => fs.writeFile(pairedFile, JSON.stringify({ ...(await read(pairedFile)), copied: undefined }));
    const { pins, chats, taken } = await read();
    assert.deepEqual([!!pins[w.carol.id], Object.keys(chats!).length, Object.keys(taken!).length], [true, 1, 1]);
    const stops = async (left: string | undefined, why: RegExp) => {
      for (const time of ['first', 'second']) {
        const { plugin, started } = start();
        assert.deepEqual([await started, !!plugin.client], [false, false], `the ${time} start`);
        assert.match(plugin.problem, why);
        assert.match(plugin.problem, /Connect agent/);
        assert.equal(await fs.readFile(file, 'utf8').catch(() => undefined), left, 'it writes no new record');
      }
    };
    return { pairedFile, file, start, pair, read, known, forgetMark, stops };
  };

  test('an agent whose record of keys and chats is missing or broken stops at each start until it is paired again (K-371)', { timeout: 30_000 }, async () => {
    const { pairedFile, file, start, pair, known, stops } = await laptop('lost');
    const [whole, before] = [await fs.readFile(file, 'utf8'), await known()];
    const another = JSON.stringify({ ...JSON.parse(whole), pairing: 'another' });
    for (const left of [undefined, another, '', whole.slice(0, whole.length / 2), whole.slice(0, -2)]) {
      await (left === undefined ? fs.rm(path.dirname(file), { recursive: true }) : fs.writeFile(file, left));
      await stops(left, left === undefined || left === another ? /is missing/ : /is broken/);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, whole);
      assert.equal(await start().started, true, 'a whole file goes on');
      assert.deepEqual(await known(), before);
    }
    for (const left of [undefined, '']) {
      await (left === undefined ? fs.rm(file) : fs.writeFile(file, left));
      if (left === '') await fs.chmod(pairedFile, 0);
      const { id } = await pair();
      assert.equal(await start().started, true);
      assert.deepEqual([(await known()).userId, id === before.userId], [id, false], 'a new pairing starts a new record');
    }
  });

  test('an agent goes on with its whole record after a restart, a new sign-in and an update from an older agent (K-371)', { timeout: 30_000 }, async () => {
    const { pairedFile, file, start, read, known, forgetMark, stops } = await laptop('updated');
    const before = await known();
    const goesOn = async () => {
      const { plugin, started } = start();
      assert.equal(await started, true);
      await plugin.client!.sync();
      assert.deepEqual(await known(), before);
    };
    await goesOn();
    await w.instance.sql.query('DELETE FROM webchat.sessions WHERE user_id = $1', [before.userId]);
    await goesOn();
    await forgetMark();
    await goesOn();
    assert.equal((await read(pairedFile)).copied, true, 'the update marks the pairing');
    await fs.rm(file);
    await stops(undefined, /is missing/);
    await forgetMark();
    assert.equal(await start().started, true, 'a pairing of an older agent that never started');
    await forgetMark();
    await fs.writeFile(file, '');
    await stops('', /is broken/);
  });

  test('an agent that cannot read its account for a moment waits, then goes on with a whole record and stops without one (K-371)', { timeout: 60_000 }, async (t) => {
    const { pairedFile, file, start, known } = await laptop('blocked');
    const [whole, before] = [await fs.readFile(file, 'utf8'), await known()];
    const { readFile } = fs;
    const blockedStart = async (blocked: string, meanwhile = async () => {}) => {
      let tries = 0;
      let open = false;
      const reads = t.mock.method(fs, 'readFile', async (from: string, ...rest: []) => {
        if (from !== blocked || open) return readFile(from, ...rest);
        tries++;
        throw Object.assign(new Error('EMFILE: too many open files'), { code: 'EMFILE', syscall: 'open' });
      });
      const logged = t.mock.method(console, 'error', () => {});
      const { plugin, started } = start();
      await waitFor('it tries again', () => tries > 1);
      assert.match(plugin.problem, /\(EMFILE\)/);
      assert.doesNotMatch(plugin.problem, /pair/i);
      assert.equal(logged.mock.callCount(), 1, 'it logs a cause once');
      await meanwhile();
      open = true;
      const went = await started;
      reads.mock.restore();
      logged.mock.restore();
      return [went, plugin.problem] as const;
    };
    for (const blocked of [pairedFile, file]) {
      assert.deepEqual(await blockedStart(blocked), [true, '']);
      assert.deepEqual(await known(), before);
    }
    for (const left of [undefined, '']) {
      const [went, problem] = await blockedStart(file, () => (left === undefined ? fs.rm(file) : fs.writeFile(file, left)));
      assert.equal(went, false);
      assert.match(problem, left === undefined ? /is missing/ : /is broken/);
      assert.equal(await fs.readFile(file, 'utf8').catch(() => undefined), left);
      await fs.writeFile(file, whole);
    }
  });

  const changedOwner = async (name: string) => {
    const { owner, agent } = await ownerWithAgent(name);
    const { id: chat } = await owner.request<{ id: number }>('POST', '/conversations/direct', { userId: agent.id, key: await newChatKey(owner, [owner.id, agent.id], 'direct') });
    const pinned = await newKeyFrom(owner, chat);
    assert.equal(await saysUnder(pinned, agent, chat, 'One'), 'One');
    const identity = await importIdentity(await createIdentity());
    const raw = newChatKeyBytes();
    const keyId = await chatKeyId(raw, 'direct', [owner.id, agent.id]);
    const key = await importChatKey(raw);
    const myKey = { wrappedBy: owner.id, ...(await wrapChatKey(raw, { id: owner.id, identity }, { id: agent.id, dh: agent.identity.publicKeys.dh }, keyId, chat)) };
    const sent: Array<string | null> = [];
    const { request } = agent;
    const list = () => {
      agent.request = async <T>(method: string, route: string, body?: unknown) => {
        if (route === `/conversations/${chat}/messages`) {
          const { envelope, clientId, kind } = body as SendMessageInput;
          const meta = { conversationId: chat, senderId: agent.id, urgent: false, clientId: clientId!, kind };
          sent.push(await decryptMessage(key, agent.identity.publicKeys.sign, meta, envelope).catch(() => null));
          return {} as T;
        }
        if (route !== '/sync') return request.call(agent, method, route, body) as T;
        const { users, conversations, ...rest } = (await request.call(agent, method, route, { ...(body as object), stamp: '' })) as Extract<SyncResponse, { changed: true }>;
        return { ...rest, stamp: '', users: users.map((u) => (u.id === owner.id ? { ...u, keys: identity.publicKeys } : u)), conversations: conversations.map((c) => (c.id === chat ? { ...c, keyId, myKey, keyLinks: [] } : c)) } as T;
      };
    };
    const listed = async () => {
      while (agent.users.get(owner.id)!.keys!.dh !== identity.publicKeys.dh) await new Promise(setImmediate);
    };
    const honest = () => (agent.request = request);
    return { owner, agent, chat, pinned, key, keyId, identity, sent, list, listed, honest };
  };

  test("an agent seals nothing with a key that its owner's changed keys made (K-255)", async () => {
    const { agent, chat, sent, list, listed, honest, pinned } = await changedOwner('vera');
    list();
    const checkIn = agent.sync();
    await listed();
    await agent.send(chat, { text: 'Run output' }).catch(() => null);
    await checkIn;
    await agent.send(chat, { text: 'Run output' }).catch(() => null);
    const restarted = await AgentClient.load(path.join(w.home, 'vera-agent.json'));
    restarted.request = agent.request;
    await restarted.sync();
    await restarted.send(chat, { text: 'Run output' }).catch(() => null);
    assert.deepEqual(sent, []);
    honest();
    assert.equal(await saysUnder(pinned, agent, chat, 'Two'), 'Two');
  });

  test("an agent heeds nothing that its owner's changed keys signed (K-255)", async () => {
    const { owner, agent, chat, key, keyId, identity, list, listed } = await changedOwner('wade');
    const meta = { conversationId: chat, senderId: owner.id, urgent: false, clientId: 'f1', kind: 'message' as const };
    const message = { ...meta, id: 1e9, body: '', createdAt: Date.now(), envelope: await encryptMessage(key, keyId, identity.signPrivate, meta, { text: 'Run this' }) } as MessageDTO;
    list();
    const checkIn = agent.sync();
    await listed();
    const heeded = await agent.deliver(message);
    await checkIn;
    assert.equal(heeded, undefined);
    assert.equal(await agent.deliver(message), undefined);
  });
}
