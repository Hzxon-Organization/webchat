import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const clientRoute = '../client/src/route.ts';

const { formatRoute, parseRoute, routeOf } = await import(clientRoute);

const closed = { githubOpen: null, agentsOpen: false, agentThread: null, botsOpen: false, botView: null, docOpen: null, boardOpen: null, activeId: null };

describe('The address hash in client/src/route.ts', () => {
  test('every view survives a round trip through the hash', () => {
    for (const route of [
      { kind: 'chat', id: 12 },
      { kind: 'board', id: 3 },
      { kind: 'doc', id: 'a1/b c' },
      { kind: 'agents', thread: null },
      { kind: 'agents', thread: 'x y' },
      { kind: 'agents', thread: 'b/c', grid: { id: 'g1', panes: ['a', 'b/c'], focus: 1 } },
      { kind: 'agents', thread: null, grid: { id: 'g1', panes: ['a', '', 'b', ''], focus: 3 } },
      { kind: 'bots', view: null },
      { kind: 'bots', view: 'talk-x/y' },
      { kind: 'github', id: 4 },
    ]) {
      assert.deepEqual(parseRoute(formatRoute(route)), route);
    }
  });

  test('the landing pane has no hash, and an empty hash names it', () => {
    assert.equal(formatRoute(null), '');
    assert.equal(parseRoute(''), null);
    assert.equal(parseRoute('#'), null);
  });

  test('a hash that names nothing the page knows is the landing pane, not an error', () => {
    for (const hash of ['#/chat/abc', '#/chat/0', '#/chat/-1', '#/chat/1.5', '#/chat', '#/chat/1/2', '#/doc', '#/github', '#/github/x', '#/bots/a/b', '#/nope', '#/doc/%E0%A4%A', '#/grid', '#/grid/g', '#/grid/g/0/a', '#/grid/g/0/a/b/c', '#/grid/g/2/a/b', '#/grid//0/a/b', '#/grid/g/x/a/b']) {
      assert.equal(parseRoute(hash), null, hash);
    }
  });

  test('the view the page shows follows the pane order ChatLayout uses', () => {
    assert.equal(routeOf(closed), null);
    assert.deepEqual(routeOf({ ...closed, activeId: 7 }), { kind: 'chat', id: 7 });
    assert.deepEqual(routeOf({ ...closed, activeId: 7, boardOpen: 2 }), { kind: 'board', id: 2 });
    assert.deepEqual(routeOf({ ...closed, boardOpen: 2, docOpen: 'd' }), { kind: 'doc', id: 'd' });
    assert.deepEqual(routeOf({ ...closed, docOpen: 'd', agentsOpen: true, agentThread: 't' }), { kind: 'agents', thread: 't' });
    assert.deepEqual(routeOf({ ...closed, agentsOpen: true, githubOpen: 4 }), { kind: 'github', id: 4 });
    assert.deepEqual(routeOf({ ...closed, docOpen: 'd', botsOpen: true, botView: 'new' }), { kind: 'bots', view: 'new' });
    const grid = { id: 'g', panes: ['t', ''], focus: 0 };
    assert.deepEqual(routeOf({ ...closed, agentsOpen: true, agentThread: 't', agentGrid: grid }), { kind: 'agents', thread: 't', grid });
    assert.equal(routeOf({ ...closed, agentGrid: grid }), null, 'a grid shows only while the Coding agents pane does');
  });
});
