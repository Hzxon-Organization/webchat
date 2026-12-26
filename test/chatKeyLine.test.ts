import './fakeBrowser.ts';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

Object.assign(globalThis, { React });
const [clientStore, clientChatView] = ['../client/src/store.ts', '../client/src/components/ChatView.tsx'];
const { store } = await import(clientStore);
const { ChatView } = await import(clientChatView);

const [ME, ANN, MALLORY, CHAT] = [1, 2, 3, 9];
const person = (id: number, displayName: string) => ({ id, displayName, agentOwner: null, keys: null });
const message = (id: number, kid: string) => ({ id, conversationId: CHAT, senderId: ANN, clientId: `c${id}`, createdAt: id, kind: 'message', security: 'encrypted', text: `Text ${id}`, envelope: { kid } });
const link = { keyId: 'k2', previousKeyId: 'k1' };

function shown(messages: object[], fields = {}) {
  const conversation = { id: CHAT, type: 'group', title: 'Study', projectId: null, members: [ME, ANN, MALLORY].map((userId) => ({ userId, lastReadId: 0, lastDeliveredId: 0 })), keyId: 'k2', myKey: { wrappedBy: MALLORY }, keyLinks: [link], needsNewKey: false, muted: false, ...fields };
  store.set((s: object) => ({
    ...s,
    me: person(ME, 'Me'),
    users: { [ANN]: person(ANN, 'Ann'), [MALLORY]: person(MALLORY, 'Mallory') },
    conversations: { [CHAT]: conversation },
    messages: { [CHAT]: messages },
    historyComplete: { [CHAT]: true },
  }));
  return renderToStaticMarkup(React.createElement(ChatView, { conversation, onAddPeople: () => undefined, onMembers: () => undefined }));
}

describe("A chat's newest key, in client/src/components/ChatView.tsx (K-173)", () => {
  test('a line names them where the key changed', () => {
    assert.match(shown([message(1, 'k1'), message(2, 'k2')]), /Text 1.*new key from Mallory.*Text 2/s);
    assert.match(shown([message(1, 'k1')]), /Text 1.*new key from Mallory/s, 'before anyone writes with it');
    assert.match(shown([message(1, 'k1')], { keyLinks: [] }), /new key from Mallory/, 'though the server dropped its link');
    assert.match(shown([]), /new key from Mallory/, 'in a chat with no messages');
    assert.match(shown([message(1, 'k1')], { myKey: { wrappedBy: ME } }), /Text 1.*You made a new key/s);
  });

  test('a chat that still has its first key shows no line', () => {
    assert.doesNotMatch(shown([message(1, 'k2')], { keyLinks: [] }), /new key/);
  });

  test('a chat that no page makes a new key for shows who would get it, and a button', () => {
    assert.match(shown([message(1, 'k2')], { keyByHand: true }), />Check who gets the key.*You, Ann, Mallory\..*Make a new key/s);
    assert.match(shown([message(1, 'k2')], { keyByHand: true, needsNewKey: true }), /saw nobody leave.*You, Ann, Mallory\./s);
    assert.match(shown([message(1, 'k2')], { keyByHand: true, needsNewKey: true, unproven: [ANN, MALLORY] }), />This device cannot confirm Ann, Mallory, so check who gets the key.*You, Ann, Mallory\./s);
    assert.match(shown([message(1, 'k2')], { keyByHand: true, needsNewKey: true, unproven: [ANN, MALLORY, 4, 5] }), /cannot confirm 4 people, so check/);
    assert.doesNotMatch(shown([message(1, 'k2')]), /Make a new key/);
  });
});

describe('A message that was not sent, in client/src/components/ChatView.tsx (K-335)', () => {
  test("another person's message with the same client id does not show it", () => {
    store.set((s: object) => ({ ...s, pending: { c1: 'failed' } }));
    const mine = { ...message(-5, 'k2'), senderId: ME, clientId: 'c1' };
    const parts = shown([message(1, 'k2'), mine]).split('Not sent. Try again');
    assert.deepEqual([parts.length, /Text 1.*Text -5/s.test(parts[0]!)], [2, true]);
  });
});
