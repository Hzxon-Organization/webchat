import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

// The path lives in a variable so the tools tsconfig, which has no DOM types, does not typecheck
// the client module. tsx still loads it.
const clientTabs = '../client/src/tabs.ts';

const { follow, offered, step, tabKey } = await import(clientTabs);

// Team 1 has channel 10 and its doc; team 2 has channel 20; chat 30 is a direct chat.
const state = {
  projects: { 1: { id: 1 }, 2: { id: 2 } },
  conversations: { 10: { id: 10, projectId: 1 }, 20: { id: 20, projectId: 2 }, 30: { id: 30, projectId: null } },
  docs: { d: { id: 'd', conversationId: 10 } },
};
const keyOf = (route: unknown) => tabKey(state, route);
const tab = (route: unknown) => ({ route, back: [], forward: [] });
const routes = (tabs: Array<{ route: unknown }>) => tabs.map((t) => t.route);

const general = { kind: 'chat', id: 10 };
const board = { kind: 'board', id: 1 };
const other = { kind: 'chat', id: 20 };
const session = { kind: 'agents', thread: 's1' };
const ask = { kind: 'agents', thread: null };

describe('Tabs of the desktop app in client/src/tabs.ts (R-113)', () => {
  test('a team holds its channels, docs, board and pull requests; a session holds itself, and the Ask your agent form a new one; chats are no tab', () => {
    for (const route of [general, board, { kind: 'doc', id: 'd' }, { kind: 'github', id: 1 }]) assert.equal(keyOf(route), 'team:1');
    assert.equal(keyOf(session), 'session:s1');
    assert.equal(keyOf(ask), 'session:');
    for (const route of [null, { kind: 'chat', id: 30 }, { kind: 'chat', id: 99 }, { kind: 'board', id: 9 }, { kind: 'doc', id: 'gone' }]) {
      assert.equal(keyOf(route), null, JSON.stringify(route));
    }
  });

  test('the first team or session opens a tab, and a chat leaves the tabs alone', () => {
    const one = follow([], -1, general, keyOf);
    assert.deepEqual(routes(one), [general]);
    assert.equal(follow(one, 0, { kind: 'chat', id: 30 }, keyOf), one);
  });

  test("a move inside a team stays in its tab, and Back walks that tab's own history", () => {
    const tabs = follow([tab(general)], 0, board, keyOf);
    assert.deepEqual(routes(tabs), [board]);
    assert.deepEqual(tabs[0].back, [general]);
    const back = step(tabs[0], -1);
    assert.deepEqual(back, { route: general, back: [], forward: [board] });
    assert.deepEqual(step(back, 1), { route: board, back: [general], forward: [] });
    assert.equal(step(back, -1), undefined);
  });

  test('another team of the same kind changes the open tab, unless it has a tab of its own', () => {
    const changed = follow([{ route: board, back: [general], forward: [] }, tab(session)], 0, other, keyOf);
    assert.deepEqual(routes(changed), [other, session]);
    // Its history starts over: Back to the old team would show it in two tabs once that has its own.
    assert.deepEqual(changed[0].back, []);
    const both = [tab(general), tab(session), tab(other)];
    assert.equal(follow(both, 0, other, keyOf), both, 'its own tab already shows it');
  });

  test('the other kind opens a tab after the open one, or jumps to its own', () => {
    assert.deepEqual(routes(follow([tab(general), tab(other)], 0, session, keyOf)), [general, session, other]);
    assert.deepEqual(routes(follow([tab(general)], -1, session, keyOf)), [general, session], 'from no tab, at the end');
    const tabs = [tab(general), tab(session)];
    assert.equal(follow(tabs, 0, session, keyOf), tabs);
  });

  test('the New session tab becomes the session its form starts (R-120)', () => {
    assert.deepEqual(routes(follow([tab(general), tab(ask)], 1, session, keyOf)), [general, session]);
    assert.deepEqual(routes(follow([tab(general)], 0, ask, keyOf)), [general, ask]);
  });

  test("a session's tab becomes the grid it starts, and the grid keeps its tab while its panes change (R-127)", () => {
    const grid = (panes: string[], focus = 0) => ({ kind: 'agents', thread: panes[focus] || null, grid: { id: 'g', panes, focus } });
    assert.equal(keyOf(grid(['s1', ''])), 'session:grid:g');
    const started = follow([tab(general), tab(session)], 1, grid(['s1', '']), keyOf);
    assert.deepEqual(routes(started), [general, grid(['s1', ''])]);
    const filled = follow(started, 1, grid(['s1', 's2'], 1), keyOf);
    assert.deepEqual(routes(filled), [general, grid(['s1', 's2'], 1)]);
    assert.deepEqual(filled[1].back, [grid(['s1', ''])]);
  });
});

describe('What the launcher offers, in client/src/tabs.ts (R-114)', () => {
  const offers = [
    { title: 'Thesis Circle', at: 1 },
    { title: 'Capstone: Smart Parking', at: 5 },
    { title: 'Add due dates to board cards', team: 'HCI Studio', at: 4 },
    { title: 'Fix push keys on Safari', team: 'Capstone: Smart Parking', at: 6 },
    { title: 'Data Mining', at: 3 },
    { title: 'Write tests', team: 'Capstone: Smart Parking', at: 2 },
    { title: 'Mobile Dev Lab', at: 7 },
  ];
  const titles = (query: string) => offered(offers, query).map((o: { title: string }) => o.title);

  test('with no query, the six most recently active', () => {
    assert.deepEqual(titles('  '), ['Mobile Dev Lab', 'Fix push keys on Safari', 'Capstone: Smart Parking', 'Add due dates to board cards', 'Data Mining', 'Write tests']);
  });

  test("a title's start, then a word's start, then anywhere in it, then the team's name, the most recent first in each", () => {
    assert.deepEqual(titles('CA'), ['Capstone: Smart Parking', 'Add due dates to board cards', 'Fix push keys on Safari', 'Write tests']);
    assert.deepEqual(titles('ir'), ['Thesis Circle']);
    assert.deepEqual(titles('zz'), []);
  });

  test('at most eight, so they and New session fit Cmd+1 to Cmd+9 (R-120)', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ title: `Team ${i}`, at: i }));
    assert.equal(offered(many, 'team').length, 8);
  });
});
