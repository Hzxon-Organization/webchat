import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { beforeEach, describe, test } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';

// react-dom/server runs useSyncExternalStore, which useAppState reads the store with, only with a
// server snapshot, so the page's snapshot stands in for a missing one. The client modules below are
// imported after this, so their `import { useSyncExternalStore } from 'react'` gets this one. tsx
// compiles their JSX to calls of a global React.
const React = createRequire(import.meta.url)('react');
const { useSyncExternalStore } = React;
React.useSyncExternalStore = (subscribe: unknown, snapshot: unknown, server = snapshot) => useSyncExternalStore(subscribe, snapshot, server);

// The client modules reach modules that touch the browser when they load, so these stand in for it.
// attention.ts checks every 10 seconds whether the user looks, which would keep Node running.
// Astryx's components ask for an animation frame when they load.
const { setInterval } = globalThis;
const events = new EventTarget();
delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
Object.assign(globalThis, {
  React,
  window: globalThis,
  addEventListener: events.addEventListener.bind(events),
  removeEventListener: events.removeEventListener.bind(events),
  matchMedia: () => ({ matches: false, addEventListener: () => {} }),
  document: Object.assign(new EventTarget(), { visibilityState: 'visible', hasFocus: () => true, documentElement: { dataset: {} } }),
  setInterval: (...args: Parameters<typeof setInterval>) => setInterval(...args).unref(),
  requestAnimationFrame: (run: () => void) => setTimeout(run),
});

// The paths live in variables so the tools tsconfig, which has no DOM types, does not typecheck
// the client modules. tsx still loads them.
const clientStore = '../client/src/store.ts';
const agentAsks = '../client/src/components/AgentAsks.tsx';
const sidebar = '../client/src/components/Sidebar.tsx';
const harnessPicker = '../client/src/components/HarnessPicker.tsx';
const agentBrief = '../client/src/components/AgentBrief.tsx';
const { store } = await import(clientStore);
const { AgentAsks } = await import(agentAsks);
const { Rail } = await import(sidebar);
const { offered } = await import(harnessPicker);
const { seatsOf } = await import(agentBrief);

const ME = 1;
const AGENT = 2;
const now = Date.now();
const message = (id: number, senderId: number, clientId: string, ask: object) => ({
  id,
  conversationId: 9,
  senderId,
  clientId,
  createdAt: now,
  security: 'encrypted',
  text: '',
  ask,
});

beforeEach(() => {
  store.set((s: object) => ({
    ...s,
    me: { id: ME, username: 'ann', displayName: 'Ann', agentOwner: null },
    users: { [AGENT]: { id: AGENT, username: 'laptop', displayName: 'Laptop', agentOwner: ME, agentRepos: [] } },
    conversations: { 9: { id: 9, type: 'direct', members: [{ userId: ME }, { userId: AGENT }], unread: 0, muted: false } },
    messages: {},
    pending: {},
  }));
});

describe("An agent's link or connect request in client/src/components/AgentAsks.tsx", () => {
  test('an answer that did not send leaves the request open, so Approve and Decline show again', () => {
    const request = message(1, AGENT, 'r1', { kind: 'link', step: 'request', harness: 'Codex' });
    const answer = message(-now, ME, 'a1', { kind: 'link', step: 'approve', to: 'r1', sentAt: now });
    const shown = (pending?: string) => {
      store.set((s: object) => ({ ...s, messages: { 9: pending ? [request, answer] : [request] }, pending: pending ? { a1: pending } : {} }));
      return renderToStaticMarkup(React.createElement(AgentAsks)).includes('Approve linking Codex');
    };
    assert.equal(shown(), true);
    assert.equal(shown('sending'), false, 'while it sends, it counts as answered');
    assert.equal(shown('failed'), true);
    store.set((s: object) => ({ ...s, messages: { 9: [request, { ...answer, id: 2 }] }, pending: {} }));
    assert.equal(renderToStaticMarkup(React.createElement(AgentAsks)), '', 'once the server has it');
  });
});

describe("The places' dots in client/src/components/Sidebar.tsx", () => {
  test("an agent's unread answer dots Agents, not Chats, whose list leaves its chat out", () => {
    // Each place with a dot, and the dot's kind.
    const dots = () =>
      [...renderToStaticMarkup(React.createElement(Rail, { onNotifications: () => {} })).matchAll(/rail-dot (\w+)".*?rail-label">(\w+)</g)].map(
        ([, dot, place]) => `${place} ${dot}`,
      );
    store.set((s: { conversations: Record<number, object> }) => ({ ...s, conversations: { 9: { ...s.conversations[9], unread: 2 } } }));
    assert.deepEqual(dots(), ['Agents warn']);
    store.set((s: { users: object; conversations: object }) => ({
      ...s,
      users: { ...s.users, 3: { id: 3, username: 'bo', displayName: 'Bo', agentOwner: null } },
      conversations: { ...s.conversations, 10: { id: 10, type: 'direct', members: [{ userId: ME }, { userId: 3 }], unread: 1, muted: false } },
    }));
    assert.deepEqual(dots(), ['Chats accent', 'Agents warn']);
  });
});

describe('The model and effort New chat signs, in client/src/components/HarnessPicker.tsx (R-072)', () => {
  test('a pick made for another harness or laptop gives way to the default where this one does not offer it', () => {
    const laptopA = [
      { name: 'Codex', models: ['gpt-5-codex'], efforts: { '': ['low', 'high', 'xhigh'] } },
      { name: 'Claude Code', models: ['opus'], efforts: { '': ['low', 'high'] } },
    ];
    assert.deepEqual(offered(laptopA, 'Codex', 'gpt-5-codex', 'xhigh'), { model: 'gpt-5-codex', effort: 'xhigh' });
    assert.deepEqual(offered(laptopA, 'Claude Code', 'gpt-5-codex', 'xhigh'), { model: undefined, effort: undefined });
    assert.deepEqual(offered(laptopA, 'Claude Code', 'gpt-5-codex', 'high'), { model: undefined, effort: 'high' }, 'an effort its default model takes');
    const laptopB = [{ name: 'Codex', models: ['o3'] }];
    assert.deepEqual(offered(laptopB, 'Codex', 'gpt-5-codex', 'high'), { model: undefined, effort: undefined });
    assert.deepEqual(offered(undefined, undefined, 'gpt-5-codex', 'high'), { model: undefined, effort: undefined }, 'before the agent lists its harnesses');
  });
});

describe("Where a card's brief runs, in client/src/components/AgentBrief.tsx (R-036)", () => {
  test('a linked repository the laptop has a folder of shows once, whatever the case of its name', () => {
    // An agent that takes cards, with a folder of each repository named.
    const laptop = (online: boolean, ...repos: string[]) => ({ id: AGENT, online, lastSeen: 0, protocol: 3, agentRepos: repos.map((repo) => ({ repo, online, lastSeen: 0, protocol: 3 })) });
    const where = (agent: object, linked: string[]) => seatsOf(agent, linked).map((s: { repo: string; noFolder?: boolean }) => `${s.repo}${s.noFolder ? ' (clones first)' : ''}`);
    assert.deepEqual(where(laptop(true, 'Hzxon/webChat'), ['Hzxon/webChat']), ['Hzxon/webChat']);
    assert.deepEqual(where(laptop(false, 'Hzxon/webChat'), ['Hzxon/webChat']), ['Hzxon/webChat'], 'while the agent sleeps');
    assert.deepEqual(where(laptop(true, 'hzxon/webchat', 'me/tool'), ['team/app', 'Hzxon/webChat']), ['team/app (clones first)', 'hzxon/webchat', 'me/tool']);
  });
});
