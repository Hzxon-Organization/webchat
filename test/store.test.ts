import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

const clientStore = '../client/src/store.ts';

const { actions, localEditCount, reloadPath, store } = await import(clientStore);
const chat = (id: number) => ({ id, projectId: null });
const project = (id: number) => ({ id, memberIds: [] });
const noMarks = { keyWarnings: new Set(), verified: new Set() };

describe('A check-in answer in client/src/store.ts, against changes this page made (K-15, D-069)', () => {
  beforeEach(() => actions.reset());

  test('an answer requested before the page added a chat is ignored, so the chat stays', () => {
    const since = localEditCount();
    actions.upsertConversation(chat(7));
    assert.equal(actions.applySync([], [], [], [], [], since, noMarks), false);
    assert.ok(store.get().conversations[7]);
  });

  test('an answer requested after it applies, and drops a chat it no longer lists', () => {
    actions.upsertConversation(chat(7));
    assert.equal(actions.applySync([], [], [], [], [], localEditCount(), noMarks), true);
    assert.equal(store.get().conversations[7], undefined);
  });

  test('an answer requested before the page left a chat or changed a project is ignored too', () => {
    actions.upsertConversation(chat(7));
    let since = localEditCount();
    actions.dropConversation(7);
    assert.equal(actions.applySync([], [], [chat(7)], [], [], since, noMarks), false);
    assert.equal(store.get().conversations[7], undefined);
    since = localEditCount();
    actions.upsertProject(project(3));
    assert.equal(actions.applySync([], [], [], [], [], since, noMarks), false);
    assert.ok(store.get().projects[3]);
  });
});

describe('What a check-in leaves alone in client/src/store.ts (D-259)', () => {
  beforeEach(() => actions.reset());
  const message = (id: number, clientId = `c${id}`) => ({ id, conversationId: 7, senderId: 1, kind: 'message', clientId, text: `Text ${id}` });
  const ids = () => store.get().messages[7].map((m: { id: number }) => m.id);

  test('an answer that repeats what the page has keeps the same objects, and a changed chat alone is new', () => {
    const answer = (title: string) => actions.applySync([{ id: 1 }], [project(3)], [chat(7), { ...chat(8), title }], [message(5)], [], localEditCount(), noMarks);
    actions.bootstrap({ me: { id: 1 }, users: [], projects: [], conversations: [chat(7)], docs: [], docsSeen: {} });
    actions.setHistory(7, [message(4)], true);
    answer('Old');
    const before = store.get();
    answer('Old');
    for (const field of ['users', 'projects', 'conversations', 'messages', 'docs', 'pending']) assert.equal(store.get()[field], before[field], field);
    answer('New');
    assert.equal(store.get().conversations[7], before.conversations[7]);
    assert.equal(store.get().conversations[8].title, 'New');
  });

  test('messages stand by id with the unsent ones last, two of one moment included, and a sent one takes its place', () => {
    actions.setHistory(7, [message(4), message(9)], false);
    actions.addSending(message(-100, 'a'));
    actions.addSending(message(-100, 'b'));
    actions.setHistory(7, [message(2), message(3)], true);
    assert.deepEqual(ids(), [2, 3, 4, 9, -100, -100]);
    actions.addMessage(message(12, 'a'), false);
    assert.deepEqual(ids(), [2, 3, 4, 9, 12, -100]);
    assert.equal(store.get().messages[7].at(-1).clientId, 'b');
  });
});

describe('The address a reload after a deploy opens, in client/src/store.ts (D-040, K-60)', () => {
  beforeEach(() => actions.reset());

  test('names the board that is open, and the page itself once it closes', () => {
    actions.setBoardOpen(3);
    assert.equal(reloadPath(store.get()), '/?board=3');
    actions.setBoardOpen(null);
    assert.equal(reloadPath(store.get()), '/');
  });

  test('names the card open in the peek, and the board alone once the peek closes', () => {
    actions.setBoardOpen(3, 's1');
    assert.equal(reloadPath(store.get()), '/?board=3&card=s1');
    actions.setBoardCard(null);
    assert.equal(reloadPath(store.get()), '/?board=3');
  });
});

describe('The grid of sessions, in client/src/store.ts (R-127)', () => {
  beforeEach(() => actions.reset());
  const grid = () => store.get().agentGrid;

  test('the open session takes the first pane, a click fills the focused pane, and one already shown takes focus', () => {
    actions.setAgentsOpen(true, 'a');
    actions.setPanes(2);
    assert.deepEqual(grid().panes, ['a', '']);
    actions.focusPane(1);
    assert.equal(store.get().agentThread, null);
    actions.openSession('b');
    assert.deepEqual([grid().panes, grid().focus, store.get().agentThread], [['a', 'b'], 1, 'b']);
    actions.openSession('a');
    assert.deepEqual([grid().panes, grid().focus, store.get().agentThread], [['a', 'b'], 0, 'a']);
  });

  test('a new layout keeps the focused session first and the grid its id; one pane leaves the grid', () => {
    actions.setAgentsOpen(true, 'a');
    actions.setPanes(4);
    const id = grid().id;
    actions.focusPane(2);
    actions.openSession('c');
    actions.setPanes(2);
    assert.deepEqual([grid().id, grid().panes, grid().focus], [id, ['c', 'a'], 0]);
    actions.setPanes(1);
    assert.deepEqual([grid(), store.get().agentThread], [null, 'c']);
  });

  test('another view leaves the grid, and a reload brings it back by its hash', () => {
    actions.setAgentsOpen(true, 'a');
    actions.setPanes(2);
    assert.equal(reloadPath(store.get()), `/#/grid/${grid().id}/0/a/`);
    actions.setBoardOpen(3);
    assert.equal(grid(), null);
  });
});

describe('The sidebar tab, in client/src/store.ts (K-62)', () => {
  beforeEach(() => actions.reset());

  test('turns to Projects when a board or doc opens, as at a reload, so its row shows', () => {
    actions.setBoardOpen(3);
    assert.equal(store.get().tab, 'projects');
    actions.setTab('chats');
    actions.setDocOpen('d1');
    assert.equal(store.get().tab, 'projects');
  });
});

describe('The board a request opens, in client/src/store.ts', () => {
  beforeEach(() => actions.reset());

  test('opens a board on the card a request names, and the next board on none (the card-notes decision)', () => {
    actions.setBoardOpen(3, 's1');
    assert.deepEqual([store.get().boardOpen, store.get().boardCard], [3, 's1']);
    actions.setBoardOpen(4);
    assert.deepEqual([store.get().boardOpen, store.get().boardCard], [4, null]);
  });
});

describe('What the desktop app brings from the agent, in client/src/store.ts (R-077, R-080)', () => {
  beforeEach(() => actions.reset());
  const message = (id: number) => ({ id, conversationId: 7, senderId: 2, clientId: `c-${id}`, kind: 'message', text: `Answer ${id}` });

  test('an agent’s message shows once in its chat, whichever road brings it first', () => {
    actions.setHistory(7, [], true);
    actions.addMessages(7, [message(5)]);
    assert.equal(actions.applySync([], [], [chat(7)], [message(5), message(6)], [], localEditCount(), noMarks), true);
    actions.addMessages(7, [message(6)]);
    assert.deepEqual(store.get().messages[7].map((m: { id: number }) => m.id), [5, 6]);
  });

  test('a session’s live steps add up and its text replaces the last, until its turn ends or the app loses the agent', () => {
    const step = { kind: 'read', title: 'sum.js', at: 1 };
    actions.live({ chat: 7, to: 'p-1', events: [step] });
    actions.live({ chat: 7, to: 'p-1', text: 'Sum adds', thinking: true });
    assert.equal(store.get().live['7:p-1'].thinking, true, 'reasoning, as the agent marks it');
    actions.live({ chat: 7, to: 'p-1', text: 'It a' });
    actions.live({ chat: 7, to: 'p-1', text: 'It adds.' });
    assert.deepEqual(store.get().live['7:p-1'], { events: [step], text: 'It adds.', thinking: false }, 'the answer it writes replaces its reasoning');
    actions.live({ chat: 7, to: 'p-1', doing: 'Run the tests' });
    actions.live({ chat: 7, to: 'p-1', events: [step] });
    assert.equal(store.get().live['7:p-1'].doing, 'Run the tests', 'what runs now stays until the agent names something else');
    actions.live({ chat: 7, to: 'p-1', doing: '' });
    assert.equal(store.get().live['7:p-1'].doing, '');
    actions.live({ chat: 7, to: 'p-1' }, true);
    assert.equal(store.get().live['7:p-1'], undefined);
    actions.live({ chat: 7, to: 'p-2', text: 'Hm' });
    actions.live(null);
    assert.deepEqual(store.get().live, {});
  });
});
