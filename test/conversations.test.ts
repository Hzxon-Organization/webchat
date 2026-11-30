// The owner's conversations on their own (R-035), with a client that only records what it sends.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { AgentClient, OpenedMessage } from '../agent/client.ts';
import { Conversations, type Answerer } from '../agent/conversations.ts';

const [OWNER, CHAT] = [1, 7];
// What Conversations reads of the client: the owner, their direct chat, the ids it saw, and sends.
const client = { owner: OWNER, conversations: new Map([[CHAT, { type: 'direct' }]]), remember: () => true, send: async () => ({}) } as unknown as AgentClient;

test('a session that a failed first turn leaves for a new one ends, as does one a restart cut short', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-conversations-'));
  const file = path.join(dir, 'conversations.json');
  const [used, ended]: string[][] = [[], []];
  const answer: Answerer = async ({ conversation }) => {
    used.push(conversation.session);
    throw new Error('Claude Code closed.');
  };
  try {
    const conversations = new Conversations(client, file, answer, (c) => ended.push(c.session));
    await conversations.handle({ id: 1, conversationId: CHAT, senderId: OWNER, clientId: 'p-1', security: 'encrypted', content: { text: 'What does sum.js do?', prompt: { kind: 'prompt', sentAt: Date.now() } } } as unknown as OpenedMessage);
    assert.deepEqual(ended, used, 'the session the failed turn used ends, so the harness and the lab it kept for it go');

    await fs.writeFile(file, JSON.stringify([{ root: 'p-2', chat: CHAT, session: 's-cut', answered: false, prompt: 'And the test?', working: true, last: Date.now() }]));
    const restarted = new Conversations(client, file, answer, (c) => ended.push(c.session));
    await restarted.load();
    await restarted.recover();
    assert.deepEqual(ended.slice(1), ['s-cut']);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
