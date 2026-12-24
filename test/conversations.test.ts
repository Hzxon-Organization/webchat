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
