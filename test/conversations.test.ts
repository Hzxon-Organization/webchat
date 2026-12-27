import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { AgentClient, OpenedMessage } from '../agent/client.ts';
import { Conversations, type Answerer, type Conversation } from '../agent/conversations.ts';
import { waitFor } from './agentHelpers.ts';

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

describe('A queued message that its owner sends into the running turn (R-50)', () => {
  const REFUSED = new Error('no active turn to steer');
  type Said = { text: string; prompt: { kind: string; queue?: string[]; took?: string } };

  const NONE = { events: [] };

  async function chat(t: TestContext, steer: (conversation: Conversation, text: string) => Promise<void>, { onEnd, stays, lost = 0 }: { onEnd?: () => void; stays?: boolean; lost?: number } = {}) {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-conversations-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const file = path.join(dir, 'conversations.json');
    const [inputs, said]: [string[], Said[]] = [[], []];
    const ends: Array<(result: string | Error) => void> = [];
    const handled = new Set<string>();
    const told = { ...client, send: async (_: number, m: Said) => (m.prompt.took && lost-- > 0 ? Promise.reject(new Error('Offline.')) : said.push(m)), remember: (id: string) => !handled.has(id) && !!handled.add(id) } as unknown as AgentClient;
    const answer: Answerer = ({ input, signal }) => {
      inputs.push(input);
      return new Promise((resolve, reject) => {
        ends.push((result) => (typeof result === 'string' ? resolve({ reply: result }) : reject(result)));
        if (!stays) signal.addEventListener('abort', () => reject(new Error('Aborted.')));
      });
    };
    const open = () => new Conversations(told, file, answer, onEnd, undefined, undefined, undefined, undefined, undefined, steer);
    const conversations = open();
    let id = 0;
    const tell = (text: string, prompt: object, clientId = text, senderId = OWNER) =>
      conversations.handle({ id: ++id, conversationId: CHAT, senderId, clientId, security: 'encrypted', content: { text, prompt: { sentAt: Date.now(), ...prompt } } } as unknown as OpenedMessage);
    const first = tell('p-1', { kind: 'prompt', harness: 'Codex' });
    await waitFor('the turn runs', () => inputs.length === 1);
    return {
      file,
      inputs,
      ends,
      open,
      load: () => conversations.load(),
      tell,
      first,
      reply: (text: string, extra: object = {}) => tell(text, { kind: 'reply', to: 'p-1', ...extra }),
      steer: (message: string, extra: object = {}, senderId = OWNER) => tell(`steer ${message} ${++id}`, { kind: 'steer', to: 'p-1', message, ...extra }, undefined, senderId),
      saved: async () => (await conversations.save(), JSON.parse(await fs.readFile(file, 'utf8')) as Conversation[])[0]!,
      said: () => said.map(({ text, prompt: { kind, queue, took } }) => (took ? { took } : kind === 'events' ? NONE : { [kind]: text, ...(queue && { queue }) })),
    };
  }

  test('leaves the queue only once the turn took it, and no turn of its own answers it', async (t) => {
    let take!: () => void;
    const asked: string[][] = [];
    const c = await chat(t, (conversation, text) => (asked.push([conversation.harness!, conversation.session, text]), new Promise((resolve) => (take = resolve))));
    const replies = [c.reply('r-1'), c.reply('r-2')];
    const order = c.steer('r-2');
    const { session, queue } = await c.saved();
    assert.deepEqual([asked, queue, c.said()], [[['Codex', session, 'r-2']], ['p-1', 'r-1', 'r-2'], []], 'it waits until the harness confirms');
    take();
    await order;
    assert.deepEqual([(await c.saved()).queue, c.said()], [['p-1', 'r-1'], [{ took: 'r-2' }]]);
    c.ends[0]!('One.');
    await waitFor('the next turn runs', () => c.inputs.length === 2);
    c.ends[1]!('Two.');
    await waitFor('the second answer', () => c.said().length === 3);
    await sleep(20);
    assert.deepEqual(c.inputs, ['p-1', 'r-1'], 'no third turn');
    assert.deepEqual(c.said(), [{ took: 'r-2' }, { answer: 'One.', queue: ['r-1'] }, { answer: 'Two.' }]);
    await Promise.all([c.first, ...replies]);
  });

  test('stays queued when the harness refuses, can be sent again, and is answered next', async (t) => {
    let refused = 0;
    const c = await chat(t, async () => {
      refused++;
      throw REFUSED;
    });
    const reply = c.reply('r-1');
    await c.steer('r-1');
    await c.steer('r-1');
    assert.deepEqual([refused, (await c.saved()).queue, c.said()], [2, ['p-1', 'r-1'], [NONE, NONE]], 'and each refusal is a word of the agent, so the page offers the button again');
    c.ends[0]!('One.');
    await waitFor('the next turn runs', () => c.inputs.length === 2);
    c.ends[1]!('Two.');
    await Promise.all([c.first, reply]);
    assert.deepEqual([c.inputs, c.said()], [['p-1', 'r-1'], [NONE, NONE, { answer: 'One.', queue: ['r-1'] }, { answer: 'Two.' }]]);
  });

  for (const taken of [true, false]) {
    test(`a turn that ends before the harness answers waits for that answer: ${taken ? 'it took the message' : 'the message is next'}`, async (t) => {
      let settle!: () => void;
      const c = await chat(t, () => new Promise((resolve, reject) => (settle = () => (taken ? resolve() : reject(REFUSED)))));
      const reply = c.reply('r-1');
      const order = c.steer('r-1');
      c.ends[0]!('One.');
      await sleep(20);
      assert.deepEqual([c.inputs, c.said()], [['p-1'], []], 'neither the answer nor the next turn goes ahead of it');
      settle();
      await order;
      if (!taken) {
        await waitFor('the next turn runs', () => c.inputs.length === 2);
        c.ends[1]!('Two.');
      }
      await Promise.all([c.first, reply]);
      assert.deepEqual(c.inputs, taken ? ['p-1'] : ['p-1', 'r-1']);
      assert.deepEqual(c.said(), taken ? [{ took: 'r-1' }, { answer: 'One.' }] : [NONE, { answer: 'One.', queue: ['r-1'] }, { answer: 'Two.' }]);
      assert.equal((await c.saved()).queue, undefined);
    });
  }

  test('two orders for one message give it once, also when the second comes before the first is settled', async (t) => {
    const takes: Array<() => void> = [];
    const c = await chat(t, () => new Promise((resolve) => takes.push(resolve)));
    const reply = c.reply('r-1');
    const orders = [c.steer('r-1'), c.steer('r-1')];
    assert.equal(takes.length, 1, 'the second waits for the outcome of the first');
    takes[0]!();
    await Promise.all(orders);
    void c.steer('r-1');
    c.ends[0]!('One.');
    await waitFor('the answer', () => c.said().some((m) => 'answer' in m));
    void c.steer('r-1');
    await sleep(20);
    assert.deepEqual([takes.length, c.inputs, c.said()], [1, ['p-1'], [{ took: 'r-1' }, NONE, { answer: 'One.' }, NONE]]);
    await Promise.all([c.first, reply]);
  });

  test('takes the order only from its owner, signed within 10 minutes, for a plain message that waits', async (t) => {
    let asked = 0;
    const c = await chat(t, async () => void asked++);
    const file = { id: 'AAAAAAAAAAAAAAAAAAAAAA', key: 'k', name: 'shot.png', type: 'image/png', size: 4 };
    const own = { 'r-2': { files: [file] }, 'r-3': { card: { kind: 'K', title: '', body: '' } }, 'r-4': { mode: 'plan' }, 'r-5': { model: 'gpt-5.5-mini' }, 'r-6': { effort: 'high' } };
    const replies = [c.reply('r-1'), ...Object.entries(own).map(([id, extra]) => c.reply(id, extra))];
    await c.steer('r-1', {}, OWNER + 1);
    await c.steer('r-1', { to: 'p-9' });
    assert.deepEqual(c.said(), [], 'no chat of theirs waits for a word');
    await c.steer('r-1', { sentAt: Date.now() - 11 * 60_000 });
    for (const id of ['p-1', 'r-9', ...Object.keys(own)]) await c.steer(id);
    assert.deepEqual([asked, (await c.saved()).queue], [0, ['p-1', 'r-1', ...Object.keys(own)]], 'a reply with a file, a card, a mode, a model or an effort needs a turn of its own');
    assert.deepEqual(c.said(), Array(8).fill(NONE), 'and the page hears that no turn took it');
    await c.tell('Stop', { kind: 'cancel', to: 'p-1' });
    await Promise.all([c.first, ...replies]);
    await c.steer('r-1');
    assert.equal(asked, 0, 'nor after a Stop');
  });

  test('Stop drops a message that no turn took yet, and does not count one that a turn did', async (t) => {
    const settle = new Map<string, () => void>();
    const c = await chat(t, (_, text) => new Promise((resolve) => settle.set(text, resolve)));
    const replies = [c.reply('r-1'), c.reply('r-2')];
    const taken = c.steer('r-1');
    settle.get('r-1')!();
    await taken;
    const late = c.steer('r-2');
    await c.tell('Stop', { kind: 'cancel', to: 'p-1' });
    settle.get('r-2')!();
    await Promise.all([c.first, late, ...replies]);
    assert.deepEqual([c.inputs, c.said()], [['p-1'], [{ took: 'r-1' }, { failed: 'I stopped, as you asked, and dropped the message that waited.' }]]);
  });

  test('a turn that writes a pull request takes no message, since its answer is the description', async (t) => {
    let asked = 0;
    const c = await chat(t, async () => void asked++);
    c.ends[0]!('One.');
    await c.first;
    const disk = await c.saved();
    await fs.writeFile(c.file, JSON.stringify([{ ...disk, place: { branch: 'agent/fix', worktree: '/copies/fix', base: 'origin/main', tip: 'a'.repeat(40), repo: 'acme/app' } }]));
    await c.load();
    const replies = [c.tell('Open it', { kind: 'publish', to: 'p-1', title: 'Fix it' }), c.reply('r-1')];
    await waitFor('the turn writes it', () => c.inputs.length === 2);
    await c.steer('r-1');
    c.ends[1]!('A description.');
    await waitFor('the message is next', () => c.inputs.length === 3);
    c.ends[2]!('Two.');
    await Promise.all(replies);
    assert.deepEqual([asked, c.inputs[2]], [0, 'r-1']);
  });

  test('a turn that writes the summary for another coding agent takes no message', async (t) => {
    let asked = 0;
    const c = await chat(t, async () => void asked++);
    c.ends[0]!('One.');
    await c.first;
    const replies = [c.reply('over', { handover: { harness: 'Claude Code' } }), c.reply('r-1')];
    await waitFor('the summary turn runs', () => c.inputs.length === 2);
    await c.steer('r-1');
    c.ends[1]!('A summary.');
    await waitFor('the message is next', () => c.inputs.length === 3);
    c.ends[2]!('Two.');
    await Promise.all(replies);
    assert.deepEqual([asked, c.inputs[2]], [0, 'r-1']);
  });

  test('a restart between the order and its answer drops the message, and one after the take names both that the turn worked on', async (t) => {
    let take: (() => void) | undefined;
    const c = await chat(t, () => new Promise((resolve) => (take = resolve)));
    void c.reply('r-1');
    void c.reply('r-2');
    void c.steer('r-1');
    const restarted = async () => {
      const before = c.said().length;
      const again = c.open();
      await again.load();
      await again.recover();
      await again.handle({ id: 90, conversationId: CHAT, senderId: OWNER, clientId: `late-${before}`, security: 'encrypted', content: { text: '', prompt: { kind: 'steer', to: 'p-1', message: 'r-1', sentAt: Date.now() } } } as unknown as OpenedMessage);
      return c.said().slice(before);
    };
    await waitFor('the queue is saved', async () => (await c.saved()).queue?.length === 3);
    const disk = await fs.readFile(c.file);
    assert.deepEqual(await restarted(), [{ failed: 'I stopped, because Codex closed on your machine, and dropped the 2 messages that waited. Send them again.' }, NONE]);
    await fs.writeFile(c.file, disk);
    take!();
    await waitFor('the turn took it', () => c.said().some((m) => 'took' in m));
    assert.deepEqual(await restarted(), [{ failed: 'I stopped work on 2 messages, because Codex closed on your machine, and dropped the message that waited. Send them again.' }, NONE]);
    assert.deepEqual(c.inputs, ['p-1']);
  });

  test('a restart after a first turn took a message keeps its words for the next prompt, and after a later turn it asks for both', async (t) => {
    const c = await chat(t, async () => undefined);
    const restart = async () => {
      await c.saved();
      const before = c.said().length;
      const again = c.open();
      await again.load();
      await again.recover();
      assert.deepEqual(c.said().slice(before), [{ failed: 'I stopped work on 2 messages, because Codex closed on your machine. Send them again.' }]);
      return again;
    };
    void c.reply('r-1');
    await c.steer('r-1');
    const again = await restart();
    const next = again.handle({ id: 91, conversationId: CHAT, senderId: OWNER, clientId: 'r-2', security: 'encrypted', content: { text: 'r-2', prompt: { kind: 'reply', to: 'p-1', sentAt: Date.now() } } } as unknown as OpenedMessage);
    await waitFor('the next turn runs', () => c.inputs.length === 2);
    assert.equal(c.inputs[1], 'p-1\n\nr-1\n\nr-2');
    c.ends[1]!('Two.');
    await next;
    c.ends[0]!('One.');
    await c.first;
    void c.reply('r-3');
    void c.reply('r-4');
    await waitFor('a later turn runs', () => c.inputs.length === 3);
    await c.steer('r-4');
    await restart();
  });

  test('a Stop while an ended turn waits for the outcome of an order ends the session, sends the answer and names the drop', async (t) => {
    let refuse!: () => void;
    let ended = 0;
    const c = await chat(t, () => new Promise((_, reject) => (refuse = () => reject(REFUSED))), { onEnd: () => (ended++, refuse()) });
    const reply = c.reply('r-1');
    void c.steer('r-1');
    c.ends[0]!('One.');
    await sleep(20);
    await c.tell('Stop', { kind: 'cancel', to: 'p-1' });
    assert.equal(ended, 1, 'at the first Stop');
    await Promise.all([c.first, reply]);
    assert.deepEqual([c.inputs, c.said()], [['p-1'], [{ answer: 'One.' }, { failed: 'I stopped, as you asked, and dropped the message that waited.' }]]);
  });

  test('sends the word that a turn took a message once more when the first send fails', async (t) => {
    const c = await chat(t, async () => undefined, { lost: 1 });
    const reply = c.reply('r-1');
    await c.steer('r-1');
    assert.deepEqual([(await c.saved()).queue, c.said()], [['p-1'], [{ took: 'r-1' }]]);
    c.ends[0]!('One.');
    await Promise.all([c.first, reply]);
  });

  test('asks nothing of a turn that has ended, or that its owner stopped, though the coding agent would say yes', async (t) => {
    const takes: Array<() => void> = [];
    const c = await chat(t, () => new Promise((resolve) => takes.push(resolve)), { stays: true });
    const replies = [c.reply('r-1'), c.reply('r-2')];
    void c.steer('r-1');
    c.ends[0]!('One.');
    await sleep(20);
    void c.steer('r-2');
    await sleep(20);
    assert.equal(takes.length, 1, 'the turn has its answer, and waits only for the first order');
    takes[0]!();
    await waitFor('the next turn runs', () => c.inputs.length === 2);
    await c.tell('Stop', { kind: 'cancel', to: 'p-1' });
    replies.push(c.reply('r-3'));
    void c.steer('r-3');
    await sleep(20);
    assert.equal(takes.length, 1, 'a stopped turn is about to end');
    c.ends[1]!(new Error('Aborted.'));
    await waitFor('the message is next', () => c.inputs.length === 3);
    c.ends[2]!('Three.');
    await Promise.all([c.first, ...replies]);
    assert.deepEqual(c.inputs, ['p-1', 'r-2', 'r-3']);
  });

  test('a first turn that fails keeps what it took, for the next reply to go on with', async (t) => {
    const c = await chat(t, async () => undefined);
    const reply = c.reply('r-1');
    await c.steer('r-1');
    c.ends[0]!(new Error('It failed.'));
    await Promise.all([c.first, reply]);
    void c.reply('r-2');
    await waitFor('the next turn runs', () => c.inputs.length === 2);
    assert.equal(c.inputs[1], 'p-1\n\nr-1\n\nr-2');
  });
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
  const steered: string[] = [];
  const make = () => new Conversations(client, file, async ({ conversation }) => (ran.push(conversation.root), await works, { reply: 'Done.' }), undefined, undefined, undefined, undefined, undefined, undefined, async ({ root }, words) => void steered.push(root, words));
  const tell = (clientId: string, text: string, prompt: object) => conversations.handle({ id: 1, conversationId: CHAT, senderId: OWNER, clientId, security: 'encrypted', content: { text, prompt: { sentAt: Date.now(), ...prompt } } } as unknown as OpenedMessage);
  const conversations = make();
  const task = { id: 't', sentAt: 1, at: '09:00', days: [1], text: 'Check it.', repo: 'acme/app' };
  try {
    await conversations.due('d-1', CHAT, task);
    await conversations.due('d-1', CHAT, task);
    void tell('p-1', 'Hi', { kind: 'prompt' });
    while (ran.length < 2) await new Promise(setImmediate);
    assert.deepEqual([ran, conversations.activeRoots, conversations.activeScheduled], [['d-1', 'p-1'], ['d-1', 'p-1'], ['d-1']]);
    void tell('r-1', 'And the docs.', { kind: 'reply', to: 'd-1' });
    await tell('s-1', '', { kind: 'steer', to: 'd-1', message: 'r-1' });
    assert.deepEqual(steered, ['d-1', 'And the docs.'], 'its running turn takes a queued message, as in any chat');
    end();
    while (conversations.busy) await new Promise(setImmediate);
    assert.deepEqual(conversations.activeScheduled, []);
    await conversations.save();
    const restarted = make();
    await restarted.load();
    await restarted.due('d-1', CHAT, task);
    assert.equal(restarted.busy, false);
    assert.deepEqual(ran, ['d-1', 'p-1']);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('A message that waits for the reset of a limit (R-44)', () => {
  const [MINUTE, HOUR] = [60_000, 60 * 60_000];
  const NOW = Date.UTC(2027, 0, 4, 9);
  const RESET = NOW + 3 * 24 * HOUR;
  const USED_UP = new Error('The weekly limit is used up.');

  async function chat(t: TestContext, turn: () => Promise<string> = async () => 'Done.') {
    t.mock.timers.enable({ apis: ['Date'], now: NOW });
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-conversations-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true }));
    const [inputs, said, ended, handled]: [string[], object[], string[], Set<string>] = [[], [], [], new Set()];
    const told = {
      ...client,
      remember: (id: string) => !handled.has(id) && !!handled.add(id),
      send: async (_: number, { text, prompt: { kind, queue, took } }: { text: string; prompt: { kind: string; queue?: string[]; took?: string } }) => said.push(took ? { took } : { [kind]: text, ...(queue && { queue }) }),
    } as unknown as AgentClient;
    const open = async () => {
      const opened = new Conversations(told, path.join(dir, 'conversations.json'), async ({ input }) => (inputs.push(input), { reply: await turn() }), (c) => ended.push(c.root));
      await opened.load();
      await opened.recover();
      return opened;
    };
    const w = {
      conversations: await open(),
      inputs,
      said,
      ended,
      at: (now: number) => t.mock.timers.setTime(now),
      next: (does: () => Promise<string>) => void (turn = does),
      tell: (text: string, prompt: object) =>
        w.conversations.handle({ id: 1, conversationId: CHAT, senderId: OWNER, clientId: text, security: 'encrypted', content: { text, prompt: { to: 'Fix it', sentAt: Date.now(), ...prompt } } } as unknown as OpenedMessage),
      wait: (text = 'Continue', extra: object = {}) => w.tell(text, { kind: 'reply', startAt: RESET, ...extra }),
      restart: async () => {
        await w.conversations.save();
        w.conversations = await open();
      },
      /** The agent checks in at `now`, after its sweep of old chats. */
      checkIn: async (now: number) => {
        w.at(now);
        await w.conversations.sweep();
        w.conversations.tick();
        while (w.conversations.busy) await new Promise(setImmediate);
        await w.conversations.save();
      },
    };
    await w.tell('Fix it', { kind: 'prompt' });
    w.next(() => Promise.reject(USED_UP));
    await w.tell('And the test', { kind: 'reply' });
    w.next(async () => 'Tested.');
    inputs.length = said.length = 0;
    return w;
  }

  test('starts once at its time, days later, after a restart and a sleep past it, and the chat does not end meanwhile', async (t) => {
    const w = await chat(t);
    await w.wait();
    await w.checkIn(NOW + 30 * HOUR);
    await w.restart();
    await w.checkIn(RESET - 1);
    assert.deepEqual([w.inputs, w.said, w.ended], [[], [], []], 'never before its time');
    await w.checkIn(RESET + 30 * HOUR);
    assert.deepEqual([w.inputs, w.said], [['Continue'], [{ took: 'Continue' }, { answer: 'Tested.' }]]);
    await w.checkIn(RESET + 31 * HOUR);
    await w.restart();
    await w.checkIn(RESET + 32 * HOUR);
    assert.deepEqual([w.inputs.length, w.ended], [1, []]);
    await w.checkIn(RESET + 55 * HOUR);
    assert.deepEqual(w.ended, ['Fix it'], 'a day after its answer the chat ends as any other');
  });

  test('a restart during its turn says so and starts nothing again', async (t) => {
    const w = await chat(t);
    await w.wait();
    w.at(RESET);
    w.next(() => new Promise(() => undefined));
    w.conversations.tick();
    await waitFor('its turn runs', () => w.inputs.length === 1);
    w.next(async () => 'Tested.');
    await w.restart();
    await w.checkIn(RESET + MINUTE);
    assert.equal(w.inputs.length, 1);
    assert.deepEqual(w.said.slice(1), [{ failed: 'I stopped, because the coding agent closed on your machine. Send it again.' }]);
    await w.tell('Again', { kind: 'reply' });
    assert.equal(w.inputs.length, 2, 'and the chat has not ended');
  });

  test('Stop drops it, also one that the computer slept through, and the chat goes on', async (t) => {
    for (const stopped of [RESET - HOUR, RESET + HOUR]) {
      const w = await chat(t);
      await w.wait();
      w.at(stopped);
      await w.tell('Stop', { kind: 'cancel', sentAt: RESET - HOUR });
      await w.checkIn(stopped);
      await w.restart();
      await w.checkIn(RESET + 2 * HOUR);
      assert.deepEqual([w.inputs, w.said, w.ended], [[], [{ failed: 'I stopped, as you asked, and dropped the message that waited.' }], []]);
      await w.tell('Go on', { kind: 'reply' });
      assert.deepEqual(w.inputs, ['Go on']);
      t.mock.timers.reset();
    }
  });

  test('a new message replaces it, also one that comes too late to be answered, and an older one does not', async (t) => {
    const w = await chat(t);
    await w.wait();
    await w.tell('Old', { kind: 'reply', sentAt: NOW - 11 * MINUTE });
    await w.tell('Old stop', { kind: 'cancel', sentAt: NOW - 11 * MINUTE });
    assert.deepEqual(w.said.map((s) => (s as { queue?: string[] }).queue), [['Continue'], ['Continue']], 'what the agent says meanwhile names the message it still holds');
    w.at(NOW + 1);
    await w.wait('Later', { startAt: RESET + HOUR });
    await w.checkIn(RESET);
    assert.deepEqual(w.inputs, []);
    await w.tell('Do this', { kind: 'reply' });
    await w.checkIn(RESET + HOUR);
    assert.deepEqual(w.inputs, ['Do this']);
    await w.wait('Third', { startAt: RESET + 3 * HOUR });
    w.at(RESET + 2 * HOUR);
    await w.tell('Slept through', { kind: 'reply', sentAt: RESET + HOUR + 1 });
    await w.checkIn(RESET + 4 * HOUR);
    assert.deepEqual(w.inputs, ['Do this']);
  });

  test('a Stop or a new message from a device whose clock is 3 minutes behind drops it too', async (t) => {
    for (const [text, kind] of [['Stop', 'cancel'], ['Do this', 'reply']] as const) {
      const w = await chat(t);
      await w.wait();
      w.at(NOW + MINUTE);
      await w.tell(text, { kind, sentAt: NOW - 2 * MINUTE });
      await w.checkIn(RESET);
      const answer = kind === 'cancel' ? { failed: 'I stopped, as you asked, and dropped the message that waited.' } : { answer: 'Tested.' };
      assert.deepEqual([w.inputs, w.said], [kind === 'cancel' ? [] : ['Do this'], [answer]]);
      t.mock.timers.reset();
    }
  });

  test('starts nothing in a chat that its account does not have', async (t) => {
    const w = await chat(t);
    await w.wait();
    (w.conversations as unknown as { list: Conversation[] }).list[0]!.chat = CHAT + 1;
    await w.checkIn(RESET);
    assert.deepEqual([w.inputs, w.said], [[], []]);
  });

  test('of the chats that one limit stopped, at most 3 start at a check-in', async (t) => {
    const w = await chat(t);
    await w.wait('Go 0');
    for (const i of [1, 2, 3, 4]) {
      await w.tell(`Chat ${i}`, { kind: 'prompt' });
      await w.wait(`Go ${i}`, { to: `Chat ${i}` });
    }
    w.inputs.length = 0;
    await w.checkIn(RESET);
    assert.deepEqual(w.inputs, ['Go 0', 'Go 1', 'Go 2']);
    await w.checkIn(RESET + MINUTE);
    assert.deepEqual(w.inputs.slice(3), ['Go 3', 'Go 4']);
  });

  test('refuses a time that has passed or is more than 8 days away, and takes nothing else from that reply', async (t) => {
    const w = await chat(t);
    for (const startAt of [NOW - 1, NOW, NOW + 8 * 24 * HOUR + 1]) await w.wait(`At ${startAt}`, { startAt, model: 'opus', effort: 'high', mode: 'bypassPermissions' });
    const { model, effort, mode } = (w.conversations as unknown as { list: Conversation[] }).list[0]!;
    assert.deepEqual([model, effort, mode], [undefined, undefined, undefined]);
    await w.checkIn(NOW + 9 * 24 * HOUR);
    assert.deepEqual([w.inputs, w.said], [[], Array(3).fill({ failed: 'That time has passed or is more than 8 days away, so I dropped this message. Reply to go on now.' })]);
    t.mock.timers.reset();
    const edge = await chat(t);
    await edge.wait('Edge', { startAt: NOW + 8 * 24 * HOUR });
    await edge.checkIn(NOW + 8 * 24 * HOUR);
    assert.deepEqual(edge.inputs, ['Edge']);
  });

  test('a limit that is used up at its time too fails as any turn, and nothing tries again', async (t) => {
    const w = await chat(t);
    await w.wait();
    w.next(() => Promise.reject(USED_UP));
    await w.checkIn(RESET);
    await w.checkIn(RESET + HOUR);
    await w.checkIn(RESET + 23 * HOUR);
    assert.deepEqual([w.inputs, w.said], [['Continue'], [{ took: 'Continue' }, { failed: 'I could not answer. The weekly limit is used up.' }]]);
  });

  test('what the coding agent says on its own meanwhile, or a restart during another turn, names it and leaves it waiting', async (t) => {
    const w = await chat(t);
    await w.wait();
    await w.conversations.later('Fix it', { failed: 'The background task failed.' });
    await w.conversations.later('Fix it', { reply: 'The build is done.' });
    const own = w.conversations as unknown as { list: Conversation[] };
    own.list[0]!.working = true;
    await w.restart();
    assert.deepEqual(w.said.map((s) => (s as { queue?: string[] }).queue), [['Continue'], ['Continue'], ['Continue']]);
    await w.checkIn(RESET);
    assert.deepEqual(w.inputs, ['Continue']);
  });

  test('a first turn that failed starts with the words of its prompt, on the model of the waiting reply', async (t) => {
    const w = await chat(t);
    const own = w.conversations as unknown as { list: Conversation[] };
    Object.assign(own.list[0]!, { answered: false, prompt: 'Fix it' });
    await w.wait('Continue', { model: 'opus' });
    await w.restart();
    await w.checkIn(RESET);
    assert.deepEqual(w.inputs, ['Fix it\n\nContinue']);
    assert.equal((w.conversations as unknown as { list: Conversation[] }).list[0]!.model, 'opus');
  });
});
