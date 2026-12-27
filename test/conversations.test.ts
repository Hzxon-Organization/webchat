import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { AgentClient, OpenedMessage } from '../agent/client.ts';
import { Conversations, type Answerer } from '../agent/conversations.ts';

const [OWNER, CHAT] = [1, 7];
const client = { owner: OWNER, conversations: new Map([[CHAT, { type: 'direct' }]]), remember: () => true, send: async () => ({}) } as unknown as AgentClient;

test('a first turn that fails or a restart cuts short keeps its session, for the next reply to go on with', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-conversations-'));
  const file = path.join(dir, 'conversations.json');
  const [used, ended, said]: string[][] = [[], [], []];
  const told = { ...client, send: async (_: number, m: { text: string }) => said.push(m.text) } as unknown as AgentClient;
  const answer: Answerer = async ({ conversation, resume }) => {
    used.push(`${conversation.session} ${resume} ${conversation.begun}`);
    throw new Error('It failed.');
  };
  const say = (id: number, prompt: object) => ({ id, conversationId: CHAT, senderId: OWNER, clientId: `p-${id}`, security: 'encrypted', content: { text: 'Go on', prompt: { sentAt: Date.now(), ...prompt } } }) as unknown as OpenedMessage;
  try {
    const conversations = new Conversations(told, file, answer, (c) => ended.push(c.session));
    await conversations.handle(say(1, { kind: 'prompt' }));
    await conversations.handle(say(2, { kind: 'reply', to: 'p-1' }));
    const [session] = used[0]!.split(' ');
    assert.deepEqual(used, [`${session} false undefined`, `${session} false true`]);
    assert.equal(ended.length, 0);

    const cut = { chat: CHAT, answered: false, prompt: 'And the test?', working: true, last: Date.now() };
    await fs.writeFile(file, JSON.stringify([{ ...cut, root: 'p-3', session: 's-cut', harness: 'Codex' }, { ...cut, root: 'p-4', session: 's-unknown' }]));
    said.length = 0;
    const restarted = new Conversations(told, file, answer, (c) => ended.push(c.session));
    await restarted.load();
    await restarted.recover();
    assert.deepEqual(said, ['Codex', 'the coding agent'].map((name) => `I stopped, because ${name} closed on your machine. Send it again.`));
    assert.deepEqual((JSON.parse(await fs.readFile(file, 'utf8')) as { session: string; begun?: true }[]).map((c) => [c.session, c.begun]), [['s-cut', true], ['s-unknown', true]]);
    assert.equal(ended.length, 0);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('a prompt’s files are saved apart from the owner’s folders, named to the turn, and go when it ends (R-092)', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-conversations-'));
  const file = path.join(dir, 'conversations.json');
  const png = { id: 'AAAAAAAAAAAAAAAAAAAAAA', key: 'k', name: '../shot.png', type: 'image/png', size: 4 };
  const attached = { ...client, downloadFile: async () => new Uint8Array([1, 2, 3, 4]) } as unknown as AgentClient;
  let input = '';
  let folder: string | undefined;
  try {
    const conversations = new Conversations(attached, file, async (job) => {
      input = job.input;
      folder = job.conversation.attachments;
      return { reply: 'A chart.' };
    });
    await conversations.handle({ id: 1, conversationId: CHAT, senderId: OWNER, clientId: 'p-1', security: 'encrypted', content: { text: 'What is this?', prompt: { kind: 'prompt', sentAt: Date.now(), files: [png] } } } as unknown as OpenedMessage);
    const saved = path.join(folder!, 'AAAAAAAA-shot.png');
    assert.equal(path.dirname(folder!), path.join(dir, 'attachments'), 'under the agent’s own folder, whatever the name says');
    assert.deepEqual([...(await fs.readFile(saved))], [1, 2, 3, 4]);
    assert.match(input, /^What is this\?\n\nYour owner attached these files/);
    assert.ok(input.includes(saved));

    await conversations.sweep(Date.now() + 2 * 24 * 60 * 60_000);
    await assert.rejects(fs.stat(folder!), 'an ended conversation’s files go');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('a reply after a failed first turn still names the files its prompt came with', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-conversations-'));
  const png = { id: 'AAAAAAAAAAAAAAAAAAAAAA', key: 'k', name: 'shot.png', type: 'image/png', size: 4 };
  const attached = { ...client, downloadFile: async () => new Uint8Array([1, 2, 3, 4]) } as unknown as AgentClient;
  const inputs: string[] = [];
  const say = (id: number, text: string, prompt: object) => ({ id, conversationId: CHAT, senderId: OWNER, clientId: `p-${id}`, security: 'encrypted', content: { text, prompt: { sentAt: Date.now(), ...prompt } } }) as unknown as OpenedMessage;
  try {
    const conversations = new Conversations(attached, path.join(dir, 'conversations.json'), async (job) => {
      inputs.push(job.input);
      if (inputs.length < 3) throw new Error('Claude Code closed.');
      return { reply: 'A chart.' };
    });
    await conversations.handle(say(1, 'What is this?', { kind: 'prompt', files: [png] }));
    await conversations.handle(say(2, 'Try again', { kind: 'reply', to: 'p-1' }));
    await conversations.handle(say(3, 'Once more', { kind: 'reply', to: 'p-1' }));
    assert.match(inputs[0]!, /^What is this\?\n\nYour owner attached these files.*\n- .*shot\.png$/);
    assert.deepEqual(inputs.slice(1), [`${inputs[0]}\n\nTry again`, `${inputs[0]}\n\nTry again\n\nOnce more`]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Stop says that a background task goes on, and how to end it (D-248)', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-conversations-'));
  const said: string[] = [];
  const told = { ...client, send: async (_: number, m: { text: string }) => said.push(m.text) } as unknown as AgentClient;
  const say = (id: number, prompt: object) => ({ id, conversationId: CHAT, senderId: OWNER, clientId: `p-${id}`, security: 'encrypted', content: { text: 'Go on', prompt: { sentAt: Date.now(), ...prompt } } }) as unknown as OpenedMessage;
  let runs = true;
  const conversations: Conversations = new Conversations(told, path.join(dir, 'conversations.json'), async ({ conversation, signal }) => {
    await conversations.running(conversation.root, runs);
    await conversations.handle(say(2, { kind: 'cancel', to: conversation.root }));
    signal.throwIfAborted();
    return { reply: 'Never.' };
  });
  try {
    await conversations.handle(say(1, { kind: 'prompt' }));
    runs = false;
    await conversations.handle(say(3, { kind: 'reply', to: 'p-1' }));
    assert.deepEqual(said, ['I stopped, as you asked. What runs in the background goes on. Press Stop again to end it.', 'I stopped, as you asked.']);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('queued replies persist, attach queue on last part, drafts, failed and later, and keep running after a failure (D-102)', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-conversations-'));
  const file = path.join(dir, 'conversations.json');
  const sent: Array<{ text: string; prompt?: { kind: string; queue?: string[]; card?: { title: string } } }> = [];
  const told = { ...client, send: async (_: number, m: (typeof sent)[number]) => sent.push(m) } as unknown as AgentClient;
  const say = (id: number, text: string, prompt: object) => ({ id, conversationId: CHAT, senderId: OWNER, clientId: `p-${id}`, security: 'encrypted', content: { text, prompt: { sentAt: Date.now(), ...prompt } } }) as unknown as OpenedMessage;
  let releaseFirst!: () => void;
  const firstStarted = new Promise<void>((r) => (releaseFirst = r));
  let finishFirst!: () => void;
  const firstGate = new Promise<void>((r) => (finishFirst = r));
  const inputs: string[] = [];
  let savedWhileBusy: string[] | undefined;
  const conversations = new Conversations(told, file, async ({ input }) => {
    inputs.push(input);
    if (inputs.length === 1) {
      releaseFirst();
      await firstGate;
      const long = `${'a'.repeat(3000)}\n${'b'.repeat(3000)}`;
      return { reply: long, drafts: [{ kind: 'K', title: 'Bug', body: 'Details' }] };
    }
    if (inputs.length === 2) throw new Error('Transient.');
    return { reply: 'Third answered.' };
  });
  try {
    const t1 = conversations.handle(say(1, 'First', { kind: 'prompt' }));
    await firstStarted;
    const t2 = conversations.handle(say(2, 'Second', { kind: 'reply', to: 'p-1' }));
    const t3 = conversations.handle(say(3, 'Third', { kind: 'reply', to: 'p-1' }));
    for (let i = 0; i < 100; i++) {
      try {
        const saved = (JSON.parse(await fs.readFile(file, 'utf8')) as Array<{ queue?: string[] }>)[0]?.queue;
        if (saved?.length === 3) {
          savedWhileBusy = saved;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 5));
    }
    finishFirst();
    await Promise.all([t1, t2, t3]);

    assert.deepEqual(savedWhileBusy, ['p-1', 'p-2', 'p-3'], 'waiting ids are saved on disk while the first turn runs');
    assert.deepEqual(inputs, ['First', 'Second', 'Third']);
    assert.equal(sent.length, 5, 'two parts of first answer, its draft, second failure, third answer');
    assert.equal(sent[0]!.prompt?.queue, undefined, 'earlier part of a multi-part answer carries no queue');
    assert.deepEqual(sent[1]!.prompt?.queue, ['p-2', 'p-3'], 'last part carries waiting ids');
    assert.deepEqual([sent[2]!.prompt?.card?.title, sent[2]!.prompt?.queue], ['Bug', ['p-2', 'p-3']], 'draft carries waiting ids');
    assert.deepEqual([sent[3]!.prompt?.kind, sent[3]!.prompt?.queue], ['failed', ['p-3']], 'a turn failure keeps the queue');
    assert.deepEqual([sent[4]!.prompt?.kind, sent[4]!.prompt?.queue], ['answer', undefined], 'last answer omits queue');
    assert.equal((JSON.parse(await fs.readFile(file, 'utf8')) as Array<{ queue?: string[] }>)[0]?.queue, undefined);

    sent.length = 0;
    let releaseLater!: () => void;
    const waitingTurn = new Promise<void>((r) => (releaseLater = r));
    let onFourth!: () => void;
    const fourthReady = new Promise<void>((r) => (onFourth = r));
    const laterConvs = new Conversations(told, path.join(dir, 'later.json'), async ({ input }) => {
      if (input === 'Fourth') {
        onFourth();
        await waitingTurn;
        return { reply: 'After background.' };
      }
      return { reply: 'Initial.' };
    });
    await laterConvs.handle(say(10, 'Start', { kind: 'prompt' }));
    sent.length = 0;
    const t4 = laterConvs.handle(say(11, 'Fourth', { kind: 'reply', to: 'p-10' }));
    await fourthReady;
    await laterConvs.later('p-10', { reply: 'Background finished.' });
    releaseLater();
    await t4;
    assert.deepEqual(
      sent.map((m) => [m.text, m.prompt?.queue]),
      [['Background finished.', ['p-11']], ['After background.', undefined]],
      'later names the waiting message, which answers after it',
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Stop and restart recover drop waiting messages with one line (D-102, D-248)', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-conversations-'));
  const file = path.join(dir, 'conversations.json');
  const sent: Array<{ text: string; prompt?: { kind: string; queue?: string[] } }> = [];
  const told = { ...client, send: async (_: number, m: (typeof sent)[number]) => sent.push(m) } as unknown as AgentClient;
  const say = (id: number, text: string, prompt: object) => ({ id, conversationId: CHAT, senderId: OWNER, clientId: `p-${id}`, security: 'encrypted', content: { text, prompt: { sentAt: Date.now(), ...prompt } } }) as unknown as OpenedMessage;
  const started: string[] = [];
  let onRunning!: () => void;
  let runningGate = new Promise<void>((r) => (onRunning = r));
  const conversations: Conversations = new Conversations(told, file, async ({ input, signal }) => {
    started.push(input);
    onRunning();
    await new Promise<void>((_, reject) => signal.addEventListener('abort', () => reject(new Error('Aborted.')), { once: true }));
    return { reply: 'Never.' };
  });
  try {
    const t1 = conversations.handle(say(1, 'First', { kind: 'prompt' }));
    await runningGate;
    const t2 = conversations.handle(say(2, 'Second', { kind: 'reply', to: 'p-1' }));
    const t3 = conversations.handle(say(3, 'Third', { kind: 'reply', to: 'p-1' }));
    await conversations.handle(say(4, 'Stop', { kind: 'cancel', to: 'p-1' }));
    await Promise.all([t1, t2, t3]);
    assert.deepEqual(started, ['First'], 'waiting turns never started');
    assert.deepEqual(sent.map((m) => [m.text, m.prompt?.queue]), [['I stopped, as you asked, and dropped the 2 messages that waited.', undefined]]);

    sent.length = 0;
    started.length = 0;
    runningGate = new Promise<void>((r) => (onRunning = r));
    await conversations.running('p-1', true);
    const t4 = conversations.handle(say(5, 'Fourth', { kind: 'reply', to: 'p-1' }));
    await runningGate;
    const t5 = conversations.handle(say(6, 'Fifth', { kind: 'reply', to: 'p-1' }));
    await conversations.handle(say(7, 'Stop', { kind: 'cancel', to: 'p-1' }));
    await Promise.all([t4, t5]);
    assert.deepEqual(sent.map((m) => m.text), ['I stopped, as you asked, and dropped the message that waited. What runs in the background goes on. Press Stop again to end it.']);

    sent.length = 0;
    const cut = { chat: CHAT, answered: true, working: true, harness: 'Codex', last: Date.now() };
    await fs.writeFile(file, JSON.stringify([{ ...cut, root: 'p-9', session: 's-9', queue: ['p-9', 'p-10', 'p-11'] }]));
    const restarted = new Conversations(told, file, async () => ({ reply: 'Never.' }));
    await restarted.load();
    await restarted.recover();
    assert.deepEqual(sent.map((m) => [m.text, m.prompt?.queue]), [['I stopped, because Codex closed on your machine, and dropped the 2 messages that waited. Send them again.', undefined]]);
    const [saved] = JSON.parse(await fs.readFile(file, 'utf8')) as Array<{ working?: boolean; queue?: string[] }>;
    assert.deepEqual([saved!.working, saved!.queue], [false, undefined]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("a chat that ends says where its copy's work stays once the server takes the line, and asks the bench once (R-28)", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-conversations-'));
  const file = path.join(dir, 'conversations.json');
  const place = { branch: 'agent/fix', worktree: '/copies/fix', base: 'origin/main', tip: 'a'.repeat(40) };
  const [said, retired]: string[][] = [[], []];
  let online = false;
  const told = { ...client, send: async (_: number, m: { text: string }) => (online ? said.push(m.text) : Promise.reject(new Error('offline'))) } as unknown as AgentClient;
  const open = async () => {
    const conversations = new Conversations(told, file, async () => ({ reply: '' }), undefined, undefined, undefined, undefined, undefined, async (p) => (retired.push(p.worktree), 'worktree'));
    await conversations.load();
    await conversations.sweep();
  };
  try {
    await fs.writeFile(file, JSON.stringify([{ root: 'p-1', chat: CHAT, session: 's', answered: true, last: Date.now() - 25 * 60 * 60_000, place }]));
    await open();
    assert.deepEqual([said, retired], [[], ['/copies/fix']], 'the server was away when the chat ended');
    online = true;
    await open();
    await open();
    assert.deepEqual(said, ['This chat ended. I kept its copy, which holds changes that are not committed or has left the branch `agent/fix`: `/copies/fix`.']);
    assert.deepEqual(retired, ['/copies/fix']);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("a chat publishes only on its owner's signed press, once, within 10 minutes and between turns (R-48)", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-conversations-'));
  const file = path.join(dir, 'conversations.json');
  const sent: Array<{ text: string; prompt: { kind: string; queue?: string[]; pull?: object } }> = [];
  const handled = new Set<string>();
  const chats = new Map([[CHAT, { type: 'direct' }], [8, { type: 'group' }]]);
  const told = { ...client, conversations: chats, remember: (id: string) => !handled.has(id) && !!handled.add(id), send: async (_: number, m: (typeof sent)[number]) => sent.push(m) } as unknown as AgentClient;
  const press = (id: string, more: object = {}, prompt: object = {}) => ({ id: 1, conversationId: CHAT, senderId: OWNER, clientId: id, security: 'encrypted', content: { text: 'Open it', prompt: { kind: 'publish', to: 'p-1', title: 'Fix it', sentAt: Date.now(), ...prompt } }, ...more }) as unknown as OpenedMessage;
  const place = { branch: 'agent/fix', worktree: '/copies/fix', base: 'origin/main', tip: 'a'.repeat(40), repo: 'acme/app' };
  const known = { chat: CHAT, session: 's', answered: true, last: Date.now(), place };
  await fs.writeFile(file, JSON.stringify([{ ...known, root: 'p-1' }, { ...known, root: 'p-2', place: undefined }, { ...known, root: 'p-3', answered: false }, { ...known, root: 'p-4', ended: true }, { ...known, root: 'p-6', place: { ...place, repo: undefined } }]));
  const ran: Array<string | undefined> = [];
  let during = async () => {};
  const conversations = new Conversations(told, file, async ({ publish }) => {
    ran.push(publish);
    await during();
    return { reply: 'Opened.', pull: { repo: 'acme/app', number: 1 } };
  });
  const taken = () => sent.splice(0).map((m) => [m.text, m.prompt]);
  try {
    await conversations.load();
    for (const more of [{ senderId: 9 }, { security: 'plain' }, { conversationId: 8 }]) await conversations.handle(press('forged', more));
    assert.deepEqual([ran, taken()], [[], []], 'nobody else can press it');
    await conversations.handle(press('old', {}, { sentAt: Date.now() - 11 * 60_000 }));
    for (const to of ['p-2', 'p-3', 'p-4', 'p-5', 'p-6']) await conversations.handle(press(`to-${to}`, {}, { to }));
    const own = 'Only a chat that works in its own copy, and has answered there, can open a pull request.';
    assert.deepEqual(taken().map(([text]) => text), ['I got this more than 10 minutes after you sent it, so I skipped it. Reply to ask again.', own, own, 'This conversation ended after a day with no reply. Start a new one.', 'I no longer know this conversation. Start a new one.', 'This chat’s copy is older than my pull requests, so I pushed nothing. Push its branch `agent/fix` from your terminal.']);
    assert.deepEqual(ran, []);

    during = async () => {
      during = async () => {};
      await conversations.handle(press('again'));
      assert.deepEqual(taken(), [['I am still at work in this chat, so I pushed nothing. Press it again once I have answered.', { kind: 'failed', to: 'p-1', queue: ['once'] }]]);
    };
    await conversations.handle(press('once'));
    await conversations.handle(press('once'));
    assert.deepEqual([ran, taken()], [['Fix it'], [['Opened.', { kind: 'answer', to: 'p-1', pull: { repo: 'acme/app', number: 1 } }]]], 'one press runs once, and never beside a turn');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('a scheduled run starts its chat once, also when the agent hears of it again after a crash (R-46)', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-conversations-'));
  const file = path.join(dir, 'conversations.json');
  const ran: string[] = [];
  let end!: () => void;
  const works = new Promise<void>((resolve) => (end = resolve));
  const make = () => new Conversations(client, file, async ({ conversation }) => (ran.push(conversation.root), await works, { reply: 'Done.' }));
  const task = { id: 't', sentAt: 1, at: '09:00', days: [1], text: 'Check it.', repo: 'acme/app' };
  try {
    const conversations = make();
    await conversations.due('d-1', CHAT, task);
    await conversations.due('d-1', CHAT, task);
    void conversations.handle({ id: 1, conversationId: CHAT, senderId: OWNER, clientId: 'p-1', security: 'encrypted', content: { text: 'Hi', prompt: { kind: 'prompt', sentAt: Date.now() } } } as unknown as OpenedMessage);
    while (ran.length < 2) await new Promise(setImmediate);
    assert.deepEqual([ran, conversations.activeRoots, conversations.activeScheduled], [['d-1', 'p-1'], ['d-1', 'p-1'], ['d-1']]);
    end();
    while (conversations.busy) await new Promise(setImmediate);
    assert.deepEqual(conversations.activeScheduled, []);
    const restarted = make();
    await restarted.load();
    await restarted.due('d-1', CHAT, task);
    assert.equal(restarted.busy, false);
    assert.deepEqual(ran, ['d-1', 'p-1']);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
