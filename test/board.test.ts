import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const clientBoard = '../client/src/board.ts';
const sharedBoard = '../shared/board.ts';

const { afterWarnings, asksReview, cardTemplate, waitingFace, duplicates, idOf, LANE_ORDER, moved, runnerOf } = await import(clientBoard);
const { cardOf, cardsOf, cardSections, cardText, groupOf, keepReviews, parseCard, savedBy, usernamesOf, withoutAgentLines, withoutAsks, withReviews } = await import(sharedBoard);

const section = (id: string, text: string) => ({ id, text, pos: 1, failed: false });

describe('Board cards in client/src/board.ts (R-021, D-082)', () => {
  test('each template reads back as its kind, number, title and status', () => {
    const d = parseCard(section('a', cardTemplate('D', 'D-3')));
    assert.deepEqual([d.kind, d.number, d.cardId, d.title, d.status], ['D', 3, 'D-3', 'Title', 'Proposed']);
    assert.ok(d.body.startsWith('What was decided'));
    assert.deepEqual(parseCard(section('b', cardTemplate('R', 'R-012'))).status, 'Idea');
    assert.deepEqual(parseCard(section('c', cardTemplate('K', 'K-1'))).status, 'Open');
    assert.deepEqual(parseCard(section('d', cardTemplate('Q', 'Q-6'))).status, 'Open');
  });

  test('a status keeps its date and loses its final period', () => {
    const card = parseCard(section('a', '### D-7: Keep the lock\n\nStatus: Accepted 2026-11-04.\n\nWhy: it works.'));
    assert.equal(card.status, 'Accepted 2026-11-04');
    assert.equal(card.body, 'Why: it works.');
    assert.equal(groupOf('decisions', card.status), 1);
    assert.equal(groupOf('roadmap', 'Ready'), 0);
    assert.equal(groupOf('roadmap', 'Running: Ann’s agent'), 1);
    assert.equal(groupOf('roadmap', 'In review: o/r#3'), 2);
    assert.equal(groupOf('roadmap', 'Fixed in #12'), 4);
    assert.equal(groupOf('roadmap', 'Something else'), 3);
    assert.equal(groupOf('roadmap', 'Waiting for a decision'), 1, 'a card that an old run left waiting is still in the Running lane (R-042)');
  });

  test('a running card names who runs it, and a card in review its pull request', () => {
    assert.equal(runnerOf('Running: Ann'), 'Ann');
    assert.equal(runnerOf('Running: Ann’s agent'), 'Ann’s agent');
    assert.equal(runnerOf('Running: o/r#3'), 'o/r#3');
    assert.equal(runnerOf('In review: o/r#3'), 'o/r#3');
    assert.equal(runnerOf('In review'), '');
    assert.equal(runnerOf('Done in o/r#3'), '');
  });

  test('a card belongs to the member who opened it, while they are a member (the board-lanes decision)', () => {
    const opened = { ...section('a', '### K-1: Bug\n\nStatus: Open.'), openedBy: 4 };
    assert.equal(cardOf(opened, [3, 4], {}).owner, 4);
    assert.equal(cardOf(opened, [3], {}).owner, undefined, 'an owner who left owns nothing');
    assert.equal(cardOf(section('a', '### K-1: Bug'), [3, 4], {}).owner, undefined, 'an imported card has no owner');
    assert.equal(cardOf(opened, [4], {}).title, 'Bug');
  });

  test("a card's opener and words come from its oldest revision and each author's newest (the board-lanes decision)", () => {
    const row = (id: number, section: string, authorId: number, content: object | null) => ({ revision: { id, section, authorId, createdAt: id }, content });
    const cards = cardSections([
      row(1, 'title', 1, { text: 'Roadmap', board: 'roadmap' }),
      row(2, 'a', 1, { text: 'A1', pos: 1, opened: true }),
      row(3, 'b', 2, { text: 'B1', pos: 2 }),
      row(4, 'c', 1, { text: 'C1', pos: 3, opened: true }),
      row(5, 'd', 3, { text: 'D1', pos: 4, opened: true }),
      row(6, 'a', 2, { text: 'A2', pos: 1 }),
      row(7, 'c', 1, { text: 'C2', pos: 3, removed: true }),
      row(8, 'd', 3, null),
      row(9, 'a', 1, { text: 'A3', pos: 1 }),
    ]);
    assert.deepEqual(cards.map((c: { id: string }) => c.id), ['a', 'b', 'c', 'd'], 'no title; a removal waits for its owner to be known');
    const [a, b, c, d] = cards;
    assert.deepEqual([a.text, a.authorId, a.openedBy], ['A3', 1, 1], 'the same author first and last owns it');
    assert.deepEqual(a.words.map((w: { id: number }) => w.id), [9, 6], 'one word per author, newest first, not the oldest row');
    assert.equal(b.openedBy, undefined, 'a first revision without the mark opens no card');
    assert.deepEqual([c.text, c.removedBy, c.words], ['C1', 1, []], 'a removed card shows its newest other revision, and a removal is no word');
    assert.equal(cardOf(c, [1, 2, 3], {}), null, 'its owner removed it, so it is gone');
    assert.deepEqual([d.failed, d.text, d.pos, d.openedBy, d.words], [true, '', 8, 3, []], 'a newest revision that does not open keeps its opener and no word');
  });

  test('a body that starts with its own status line gives the card one status line', () => {
    const made = parseCard(section('a', cardText('K-1', 'Bug', 'Open', 'Status: Open. Found by the owner.\n\nSeen: here')));
    assert.deepEqual([made.status, made.body], ['Open', 'Seen: here']);
  });

  test('a line right under the status is text of the card, which its buttons keep (K-448)', () => {
    const text = '### R-1: Export\n\nStatus: Idea.\nAdd a button.\nAfter: R-9';
    const me = { id: 1, username: 'ann', displayName: 'Ann' };
    const card = cardOf({ ...section('a', text), openedBy: 1, words: [{ id: 1, authorId: 1, text }] }, [1], { 1: 'ann' });
    assert.deepEqual([card.status, card.body, card.after], ['Idea', 'Add a button.\nAfter: R-9', ['R-9']]);
    assert.equal(moved(card, { to: 'ready' }, me), '### R-1: Export\n\nStatus: Ready.\n\nAdd a button.\nAfter: R-9');
  });

  test('the lines that coding agents left in a card are not shown, and all other text is (D-426)', () => {
    const left = [
      "Checked: 2026-11-09. Read the board's K-1 and cardText in client/src/board.ts. No open pull requests.",
      'Checked: 2026-11-09. 2026-11-10: read D-119 on the board.',
      'Checked: 2026-12-02, clear, text 0a1b2c3d. Read 3 cards.',
      'Checked: 2026-12-02, conflict D-5 #12, text 1a2b3c4d. Read 3 cards.',
      'Checked: 2027-01-08, duplicate shared/board.ts, text 1a2b3c4d. Code at bb6e0c3: shared/board.ts.',
      'Session: 3f2b8c1e-9d47-4a06-b5e2-7c1d0f9a8e34',
      'Session: n4bQgYhMfWWaL-qgxVrQFaO_TxsrC4Is0V1sFbDwCgg',
      'Overlap with K-12: stack',
      'Overlap with #276: wait',
    ];
    for (const line of left) assert.equal(withoutAgentLines(`Seen: here\n\n${line}\n\nAfter: R-9`), 'Seen: here\n\nAfter: R-9', line);
  });

  test('a line that a person wrote stays, though it starts as an agent line does (D-426)', () => {
    const written = [
      'Checked: works on iPhone, not on iPad',
      'checked: 2026-11-20, still broken',
      'Checked: 2026-11-20. Works on iPhone, not on iPad.',
      'Checked: 2027-01-08. Read receipts work on iPhone.',
      'Checked: 2026-12-02, clear on iPhone, text cut on iPad.',
      'Session: one line that a person wrote',
      'Session: expired',
      'Overlap with header: fold',
      'overlap with K-12: wait',
    ];
    for (const line of written) assert.equal(withoutAgentLines(line), line);
  });

  test('a card without the heading is titled by its first line and has no number', () => {
    const card = parseCard(section('a', '\n## Just a note\n\nStatus: Open.\nBody'));
    assert.deepEqual([card.kind, card.number, card.title, card.status], [null, null, 'Just a note', '']);
    assert.equal(card.body, '## Just a note\n\nStatus: Open.\nBody');
  });

  test('two cards with one number are both flagged', () => {
    const cards = ['### D-1: a', '### D-1: b', '### D-2: c'].map((t, i) => parseCard(section(String(i), t)));
    assert.deepEqual([...duplicates(cards)], ['0', '1']);
  });

  test('a new id is as wide as the widest of its kind, so R-043 follows R-005 (R-040)', () => {
    assert.equal(idOf(['R-005', 'R-042', 'K-12', 'D-1'], 'R'), 'R-043');
    assert.equal(idOf(['R-005', 'K-12'], 'K'), 'K-13');
    assert.equal(idOf([], 'Q'), 'Q-1');
  });

  test('a draft counts past the drafts of its kind still waiting before it (K-1)', () => {
    assert.equal(idOf([], 'K', 1), 'K-2');
    assert.equal(idOf(['R-005'], 'R', 2), 'R-008');
  });
});

describe('A card waits for the cards its After line names (R-048)', () => {
  const me = { id: 1, username: 'ann', displayName: 'Ann' };
  const board = (...texts: string[]) => cardsOf(texts.map((t, i) => ({ id: `s${i}`, text: t, pos: i, failed: false })), [1], { 1: 'ann' });
  const byId = (cards: any[], id: string): any => cards.find((c) => c.cardId === id);

  test('a card that waits cannot be picked, and can once the card it names is Done or Fixed', () => {
    const waiting = board('### K-12: Totals type\n\nStatus: Ready.', '### R-30: Sync it\n\nStatus: Open.', cardText('K-7', 'Sums', 'Ready', 'After: K-12, R-30'));
    const k7 = byId(waiting, 'K-7');
    assert.deepEqual(k7.after, ['K-12', 'R-30'], 'the ids it names');
    assert.deepEqual(k7.waits, { on: ['K-12', 'R-30'], dropped: [], loop: [] });
    assert.equal(waitingFace(k7.waits), 'Waiting for K-12, R-30', 'the face names the cards');
    assert.equal(moved(k7, 'pick', me), null, 'nobody picks it');
    assert.equal(byId(waiting, 'K-12').waits, undefined);
    const done = board('### K-12: Totals type\n\nStatus: Done in o/r#3.', '### R-030: Sync it\n\nStatus: Fixed on 2026-11-18.', cardText('K-7', 'Sums', 'Ready', 'After: K-12, R-30'));
    const free = byId(done, 'K-7');
    assert.equal(free.waits, undefined, 'a padded id matches, and Fixed counts as Done');
    assert.ok(moved(free, 'pick', me)?.includes('Status: Running.\n\nAssignee: @ann'));
    assert.deepEqual(byId(board('### K-7: Sums\n\nStatus: Ready.\n\nAfter: K-99'), 'K-7').waits?.on, ['K-99'], 'a card the board lacks still holds it, so a typo shows');
  });

  test('a loop of After lines shows a warning on each card in it and blocks them all', () => {
    const cards = board('### K-1: One\n\nStatus: Ready.\n\nAfter: K-2', '### K-2: Two\n\nStatus: Ready.\n\nAfter: K-3', '### K-3: Three\n\nStatus: Ready.\n\nAfter: K-1', '### K-4: Four\n\nStatus: Ready.\n\nAfter: K-1');
    assert.deepEqual(byId(cards, 'K-1').waits!.loop, ['K-1', 'K-2', 'K-3', 'K-1']);
    assert.deepEqual(byId(cards, 'K-3').waits!.loop, ['K-3', 'K-1', 'K-2', 'K-3']);
    assert.deepEqual(afterWarnings(byId(cards, 'K-2').waits!), ['K-2 waits for K-3, which waits for K-1, which waits for K-2. None of them can start until one After line goes.']);
    for (const id of ['K-1', 'K-2', 'K-3']) assert.equal(moved(byId(cards, id), 'pick', me), null, id);
    assert.deepEqual(byId(cards, 'K-4').waits, { on: ['K-1'], dropped: [], loop: [] }, 'a card that waits on a loop is not in it');
    assert.deepEqual(afterWarnings(byId(board('### K-5: Self\n\nStatus: Ready.\n\nAfter: K-5'), 'K-5').waits!), ['K-5 waits for K-5. None of them can start until one After line goes.']);
    assert.equal(byId(board('### K-1: One\n\nStatus: Ready.\n\nAfter: K-2', '### K-2: Two\n\nStatus: Done on 2026-11-18.\n\nAfter: K-1'), 'K-1').waits, undefined);
  });

  test('a dropped card it names shows a warning on the waiting card, and still holds it', () => {
    const k7 = byId(board('### K-12: Totals type\n\nStatus: Dropped: K-9 covers it.', '### K-7: Sums\n\nStatus: Ready.\n\nAfter: K-12'), 'K-7');
    assert.deepEqual(k7.waits, { on: ['K-12'], dropped: ['K-12'], loop: [] });
    assert.deepEqual(afterWarnings(k7.waits!), ['K-12 was dropped. Remove it from the After line, or drop this card.']);
    assert.equal(moved(k7, 'pick', me), null);
  });
});

describe('Any member moves a card and gives it to someone, in client/src/board.ts (D-427)', () => {
  const [ann, bo, cy] = [
    { id: 1, username: 'ann' },
    { id: 2, username: 'bo' },
    { id: 3, username: 'cy' },
  ];
  const today = new Date(2026, 10, 12);
  const text = (status: string, body = 'Seen: on a phone.') => `### K-4: Fix it\n\nStatus: ${status}.\n\n${body}`;
  const word = (id: number, authorId: number, status: string, body?: string) => ({ id, authorId, text: text(status, body) });
  const names = { 1: 'ann', 2: 'bo', 3: 'cy' };
  const card = (words: ReturnType<typeof word>[], openedBy: number | null = 1, members = [1, 2, 3]) =>
    cardOf({ id: 's', text: words[0]!.text, pos: 1, failed: false, authorId: words[0]!.authorId, openedBy: openedBy ?? undefined, words }, members, names);
  const read = (written: string | null) => parseCard(section('s', written!));

  test('the newest revision says where a card is, whoever wrote it', () => {
    for (const status of ['Idea', 'Ready', 'Running', 'In review', 'Done on 2026-11-12', 'Dropped']) {
      assert.equal(card([word(2, 2, status), word(1, 1, 'Open')]).status, status, 'a member who did not open it');
      assert.equal(card([word(2, 2, status), word(1, 1, 'Open')], null).status, status, 'an imported card');
    }
  });

  test('any member moves a card from any lane to any other', () => {
    const at = { open: 'Open', ready: 'Ready', running: 'Running', review: 'In review', done: 'Fixed on 2026-11-12' };
    assert.deepEqual(LANE_ORDER, Object.keys(at));
    for (const from of LANE_ORDER) {
      for (const to of LANE_ORDER) {
        const written = moved(card([word(1, 1, at[from as 'open'])]), { to }, bo, today);
        if (from === to) assert.equal(written, null, `${from} is where it is`);
        else assert.equal(read(written).status, at[to as 'open'], `${from} to ${to}`);
      }
    }
    assert.equal(moved({ ...card([word(1, 1, 'Open')]), kind: null }, { to: 'ready' }, bo, today), null, 'text with no number is no ticket');
  });

  test('a task goes back to Idea and is Done, where a bug is Open and Fixed', () => {
    const task = parseCard(section('a', '### R-4: Export\n\nStatus: Ready.\n\nWhy: here.'));
    assert.equal(read(moved(task, { to: 'open' }, bo, today)).status, 'Idea');
    assert.equal(read(moved(task, { to: 'done' }, bo, today)).status, 'Done on 2026-11-12');
  });

  test('a card keeps its pull request on the way to Done', () => {
    const running = card([word(1, 1, 'Running: o/r#3')]);
    assert.equal(read(moved(running, { to: 'review' }, bo, today)).status, 'In review: o/r#3');
    assert.equal(read(moved(running, { to: 'done' }, bo, today)).status, 'Fixed in o/r#3');
    assert.equal(read(moved(card([word(1, 1, 'In review: o/r#3')]), { to: 'running' }, bo, today)).status, 'Running: o/r#3');
  });

  test('a card that a coding agent held goes on by hand (D-426)', () => {
    for (const status of ['Running: Bo’s agent', 'Waiting for a decision', 'Waiting for K-12: Ann and Bo choose'])
      assert.equal(read(moved(card([word(2, 1, status)]), { to: 'review' }, cy, today)).status, 'In review', status);
  });

  test('any member gives a card to any other, and takes the name off again', () => {
    const open = card([word(1, 1, 'Open')]);
    assert.equal(open.assignee, undefined);
    const given = moved(open, { assign: cy }, bo, today)!;
    assert.equal(given, text('Open', 'Assignee: @cy\n\nSeen: on a phone.'));
    const held = card([{ id: 2, authorId: 2, text: given }, word(1, 1, 'Open')]);
    assert.equal(held.assignee, 3);
    assert.equal(moved(held, { assign: cy }, bo, today), null, 'they have it');
    assert.equal(read(moved(held, { assign: ann }, cy, today)).body, 'Assignee: @ann\n\nSeen: on a phone.', 'one name at a time');
    assert.equal(moved(held, { assign: null }, ann, today), text('Open'));
  });

  test('a name typed by hand counts when it is a member’s, and else nobody has the card', () => {
    const typed = (line: string, members?: number[]) => card([word(1, 1, 'Open', `Seen: here.\n${line}`)], 1, members).assignee;
    assert.equal(typed('Assignee: @bo'), 2);
    assert.equal(typed('Assignee: @bo.'), 2, 'with a period, as other lines end');
    assert.equal(typed('Assignee: @dan'), undefined);
    assert.equal(typed('Assignee: @constructor'), undefined);
    assert.equal(cardOf(section('s', text('Open', 'Assignee: @bo')), [1], { 1: 'ann' }).assignee, undefined, 'Bo left the team');
  });

  test('a move or a new assignee keeps every blank line that a person wrote', () => {
    const code = 'Seen: here.\n\n```\none\n\n\n\ntwo\n```\n\n\nEnd.';
    const ready = card([word(1, 1, 'Ready', code)]);
    assert.equal(read(moved(ready, { to: 'open' }, cy, today)).body, code);
    const given = moved(ready, { assign: cy }, bo, today)!;
    assert.equal(read(given).body, `Assignee: @cy\n\n${code}`);
    assert.equal(read(moved(card([{ id: 2, authorId: 2, text: given }, word(1, 1, 'Ready', code)]), { assign: null }, ann, today)).body, code);
  });

  test('a card that starts to run goes to who started it, unless somebody has it', () => {
    const ready = card([word(1, 1, 'Ready')]);
    const line = (written: string | null) => read(written).body.split('\n')[0];
    assert.equal(line(moved(ready, { to: 'running' }, bo, today)), 'Assignee: @bo');
    assert.equal(line(moved(ready, 'pick', bo, today)), 'Assignee: @bo');
    const cys = card([word(1, 1, 'Ready', 'Assignee: @cy')]);
    assert.equal(line(moved(cys, { to: 'running' }, bo, today)), 'Assignee: @cy', 'a drag does not take it from Cy');
    assert.equal(moved(cys, 'pick', bo, today), null, 'so there is nothing to pick');
    assert.equal(read(moved(cys, 'pick', cy, today)).status, 'Running');
    assert.equal(moved(card([word(1, 1, 'Open')]), 'pick', bo, today), null, 'only a ready card is picked');
  });

  test('the asks to mark a card ready, from before anyone could, go with its next move', () => {
    const asked = 'Asked: 2026-11-12. @bo asks its owner to mark it ready.\n\nSeen: on a phone.';
    assert.equal(withoutAsks(asked), 'Seen: on a phone.');
    assert.equal(moved(card([word(1, 1, 'Open', asked)]), { to: 'ready' }, cy, today), text('Ready'));
  });

  test('the page shows a move before the server has it, as the server will send it back', () => {
    const words = [word(2, 2, 'Ready'), word(1, 1, 'Open')];
    const before = { id: 's', text: words[0]!.text, pos: 1, failed: false, authorId: 2, openedBy: 1, words };
    const after = savedBy(before, text('Running'), 1);
    assert.deepEqual([after.text, after.authorId, after.words], [text('Running'), 1, [word(3, 1, 'Running'), word(2, 2, 'Ready')]]);
    assert.equal(savedBy(section('d', 'x'), 'y', 1).words, undefined, 'a decision has no words');
  });

  test('only who opened a card deletes it; anyone deletes one that nobody here opened', () => {
    const row = (id: number, authorId: number, content: object | null) => ({ revision: { id, section: 's', authorId, createdAt: id }, content });
    const opened = row(1, 1, { text: text('Ready'), pos: 1, opened: true });
    const removal = (authorId: number) => row(5, authorId, { text: text('Ready'), pos: 1, removed: true });
    const [byBo] = cardsOf(cardSections([opened, row(2, 3, { text: text('Running'), pos: 1 }), removal(2)]), [1, 2, 3], {});
    assert.deepEqual([byBo.status, byBo.removedBy, byBo.text], ['Running', 2, text('Running')], 'the card stays, from the words that are no removal');
    assert.deepEqual(cardsOf(cardSections([opened, removal(1)]), [1, 2, 3], {}), [], 'who opened it removed it');
    assert.deepEqual(cardsOf(cardSections([opened, removal(2)]), [2, 3], {}), [], 'who opened it left');
    assert.deepEqual(cardsOf(cardSections([row(1, 1, { text: text('Open'), pos: 1 }), removal(2)]), [1, 2, 3], {}), [], 'an imported card');
    assert.deepEqual(cardsOf(cardSections([opened, removal(1), row(6, 2, { text: text('Ready'), pos: 1 })]), [1, 2, 3], {}), [], 'nobody brings back what they removed');
    assert.deepEqual(cardsOf(cardSections([opened, removal(1), row(6, 2, { text: text('Ready'), pos: 1, removed: true })]), [1, 2, 3], {}), [], 'not with a removal either');
    assert.equal(cardsOf(cardSections([opened, removal(1), row(6, 1, { text: text('Ready'), pos: 1 })]), [1, 2, 3], {}).length, 1, 'but they do, by writing it again');
    const healed = cardSections([opened, removal(2), row(6, 3, { text: text('Ready'), pos: 1 })])[0];
    assert.equal(healed.removedBy, undefined, 'the next write brings it back');
  });

  test('a card whose newest revision does not open says so, and no move starts from it', () => {
    const row = (id: number, authorId: number, content: object | null) => ({ revision: { id, section: 's', authorId, createdAt: id }, content });
    const [failed] = cardsOf(cardSections([row(1, 1, { text: text('Ready'), pos: 1, opened: true }), row(2, 2, null)]), [1, 2, 3], {});
    assert.deepEqual([failed.failed, failed.kind, moved(failed, { to: 'done' }, ann, today)], [true, null, null]);
  });

  test('a revision that says opened but is not the oldest gives no owner', () => {
    const row = (id: number, authorId: number, content: object) => ({ revision: { id, section: 's', authorId, createdAt: id }, content });
    const [later] = cardSections([row(1, 2, { text: text('Open'), pos: 1 }), row(2, 1, { text: text('Open'), pos: 1, opened: true })]);
    assert.equal(cardOf(later, [1, 2], {}).owner, undefined);
  });
});

describe('Reviews on a card in client/src/board.ts (D-147, D-427)', () => {
  const [ann, bo, cy, dan] = [
    { id: 1, username: 'ann' },
    { id: 2, username: 'bo' },
    { id: 3, username: 'cy' },
    { id: 4, username: 'dan' },
  ];
  const names = { 1: 'ann', 2: 'bo', 3: 'cy', 4: 'dan' };
  const today = new Date(2026, 10, 13);
  type Save = [number, string];
  const text = (status: string, reviews: string[] = []) => cardText('K-4', 'Fix it', status, withReviews('Seen: on a phone.', reviews));

  test('a hand edit keeps the review lines that stood when it began', () => {
    const asked = 'Review: @dan Changes requested 2026-11-13: The empty state is missing.';
    const stood = text('In review', [asked]);
    assert.equal(keepReviews(stood, [asked]), stood, 'typed as they stand, so nothing changes');
    assert.equal(keepReviews(text('In review'), [asked]), stood, 'a change request deleted by hand comes back');
    assert.equal(keepReviews(text('In review', ['Review: @dan Approved 2026-11-12.']), [asked]), stood, 'an old draft does not revive an approval');
    assert.equal(keepReviews(text('In review', [`${asked} Accepted 2026-11-13.`]), [asked]), stood, 'an answer comes from its button');
    assert.equal(keepReviews(stood, []), text('In review'), 'a typed line with no review behind it goes');
    const typo = stood.replace('on a phone', 'on a tablet');
    assert.equal(keepReviews(typo, [asked]), typo, 'the rest of the text is as typed');
  });
  const after = (saves: Save[], members = [1, 2, 3, 4], openedBy = 1) => {
    const words = new Map(saves.map(([authorId, written], i) => [authorId, { id: i + 1, authorId, text: written }]));
    const [authorId, newest] = saves.at(-1)!;
    return cardOf({ id: 's', text: newest, pos: 1, failed: false, authorId, openedBy, words: [...words.values()].sort((a, b) => b.id - a.id) }, members, Object.fromEntries(members.map((id) => [id, names[id as 1]])));
  };
  const play = (saves: Save[], user: typeof ann, move: unknown): Save[] => {
    const next = moved(after(saves), move, user, today);
    assert.ok(next, `${user.username} may ${JSON.stringify(move)}`);
    return [...saves, [user.id, next]];
  };
  const linesOf = (saves: Save[]) => saves.at(-1)![1].split('\n').filter((l) => l.startsWith('Review: '));
  const verdicts = (saves: Save[], members?: number[]) => after(saves, members).reviews.map((r: { name: string; verdict: string; answer?: string }) => [r.name, r.verdict, r.answer]);
  const inReview = play(play([[1, text('Ready')]], bo, 'pick'), bo, { to: 'review' });
  const changed = play(play(inReview, bo, { request: dan }), dan, { changes: 'The empty\nstate is missing.' });
  const CHANGE = 'Review: @dan Changes requested 2026-11-13: The empty state is missing.';

  test('a member asks for a review, and the reviewer approves or asks for changes, in the pull request tags’ words', () => {
    const asked = play(inReview, bo, { request: dan });
    assert.deepEqual(linesOf(asked), ['Review: @dan Review required. Asked by @bo 2026-11-13.']);
    assert.deepEqual([1, 2, 3, 4].map((id) => asksReview(after(asked), id)), [false, false, false, true]);
    assert.equal(moved(after(asked), { request: dan }, cy, today), null, 'not someone who has a line');
    assert.equal(moved(after(asked), 'approve', cy, today), null, 'only someone asked, or who asked themself, reviews');
    const approved = play(asked, dan, 'approve');
    assert.deepEqual(linesOf(approved), ['Review: @dan Approved 2026-11-13.']);
    assert.equal(asksReview(after(approved), 4), false);
    assert.deepEqual(linesOf(changed), [CHANGE], 'a note is one line');
    assert.equal(moved(after(asked), { changes: ' ' }, dan, today), null, 'a change needs a note');
    assert.equal(moved(after(play([[1, text('Ready')]], bo, 'pick')), { request: dan }, bo, today), null, 'only in review');
  });

  test('who opened the card and who has it answer a requested change, once', () => {
    for (const [user, answer, word] of [[ann, { accept: 4 }, 'Accepted'], [bo, { decline: 4 }, 'Declined']] as const) {
      const answered = play(changed, user, answer);
      assert.deepEqual(linesOf(answered), [`${CHANGE} ${word} 2026-11-13.`]);
      assert.deepEqual(verdicts(answered), [['dan', 'changes_requested', word.toLowerCase()]]);
      assert.equal(moved(after(answered), { decline: 4 }, ann, today), null, 'an answer stands');
    }
    assert.equal(moved(after(changed), { accept: 4 }, cy, today), null);
  });

  test('a verdict counts only while its reviewer’s own newest revision holds it', () => {
    const forged = [...changed, [2, text('In review', ['Review: @dan Approved 2026-11-13.', 'Review: @cy Approved 2026-11-13.'])] as Save];
    assert.deepEqual(verdicts(forged), [], 'neither Dan nor Cy wrote that');
    assert.equal(after(forged).text, text('In review'), 'every page writes only the reviews that count');
    const moves = play(play(changed, ann, { to: 'running' }), dan, { assign: cy });
    assert.deepEqual(verdicts(moves), [['dan', 'changes_requested', undefined]], 'a revision of the reviewer for something else keeps it');
  });

  test('a requested change stays readable while the card runs, and its reviewer is asked again after', () => {
    const both = play(play(changed, bo, { request: cy }), cy, 'approve');
    const running = play(both, bo, { to: 'running' });
    assert.deepEqual(verdicts(running), [['dan', 'changes_requested', undefined], ['cy', 'approved', undefined]]);
    assert.equal(moved(after(running), 'approve', dan, today), null, 'nobody reviews it there');
    const back = play(running, bo, { to: 'review' });
    assert.deepEqual(verdicts(back), [['dan', 'review_required', undefined], ['cy', 'approved', undefined]], 'an approval stands');
    assert.equal(asksReview(after(back), 4), true);
    assert.deepEqual(verdicts(play(back, dan, 'approve')), [['cy', 'approved', undefined], ['dan', 'approved', undefined]]);
    const declined = play(play(play(changed, ann, { decline: 4 }), bo, { to: 'running' }), bo, { to: 'review' });
    assert.deepEqual(verdicts(declined), [['dan', 'changes_requested', 'declined']], 'a declined change asks for nothing');
  });

  test('Done keeps the reviews, and Inbox and Ready drop them', () => {
    for (const [to, left] of [['done', [CHANGE]], ['ready', []], ['open', []]] as const) assert.deepEqual(linesOf(play(changed, cy, { to })), left, to);
  });

  test('a reviewer who left counts for nothing', () => {
    assert.deepEqual(verdicts(changed, [1, 2, 3]), []);
    assert.equal(after(changed, [1, 2, 3]).text.includes('@dan'), false, 'so pages drop the line');
  });

  test('a change with no note does not count', () => {
    const bare = [...play(inReview, bo, { request: dan }), [4, text('In review', ['Review: @dan Changes requested 2026-11-13.'])] as Save];
    assert.deepEqual(verdicts(bare), [], 'so it is no line at all');
    assert.equal(moved(after(bare), { accept: 4 }, ann, today), null);
  });

  test('a member whom the page does not know reviews nothing, as an account that the server hides', () => {
    assert.deepEqual(usernamesOf([1, 9], { 1: { username: 'ann' } }, null), { 1: 'ann' });
  });
});
