import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { textHash } from '../shared/e2ee.ts';
import './fakeBrowser.ts';

const clientDocs = '../client/src/docs.ts';
const clientBoard = '../client/src/board.ts';
const clientApi = '../client/src/api.ts';
const clientKeyring = '../client/src/e2ee/keyring.ts';
const clientKeystore = '../client/src/e2ee/keystore.ts';
const clientStore = '../client/src/store.ts';
const docView = '../client/src/components/DocView.tsx';
const { addCard, addDrafts, beginEditing, createBoard, restoreSection, startEditing, stopEditing } = await import(clientDocs);
const { api } = await import(clientApi);
const { cardText, readCard } = await import('../shared/board.ts');
const { fits } = await import('../agent/answer.ts');
const { draftOf } = await import('../agent/drafts.ts');
const { DRAFTS } = await import('../agent/pluginSchemas.ts');
const { withChecked } = await import(clientBoard);
const { keyring } = await import(clientKeyring);
const { keystore } = await import(clientKeystore);
const { store } = await import(clientStore);

const doc = { id: 'doc1', conversationId: 1, locks: [] };
const open = () => true;
let server: Map<string, string>;
let draft: string | undefined;
let calls: string[];

beforeEach(() => {
  server = new Map();
  draft = undefined;
  calls = [];
  Object.assign(api, {
    lockSection: async (docId: string, section: string) => void calls.push(`lock ${docId} ${section}`),
    unlockSection: async (docId: string, section: string) => void calls.push(`unlock ${docId} ${section}`),
    docSections: async () => [...server.keys()].map((section, i) => ({ id: i + 1, section, authorId: 2, createdAt: 1, updatedAt: 1, envelope: section })),
  });
  keyring.openDoc = async (revision: { envelope: string }) => ({ text: server.get(revision.envelope)!, pos: 1 });
  keystore.getDraft = async () => (draft === undefined ? undefined : { userId: 0, text: draft });
});

describe('Editing a doc section in client/src/docs.ts (R-020, D-081)', () => {
  test('an edit starts from the section as the server holds it under the lock, not as the page last showed it', async () => {
    server.set('s1', 'Bo saved this a moment ago.');
    const editing = await beginEditing(doc, 's1', 'The page still shows this.', 1, false, open);
    assert.equal(editing.saved, 'Bo saved this a moment ago.');
    assert.equal(editing.text, 'Bo saved this a moment ago.');
    assert.deepEqual(calls, ['lock doc1 s1']);
  });

  test('a draft kept on the device comes back, unless it is what the page showed', async () => {
    server.set('s1', 'Bo saved this a moment ago.');
    draft = 'Typed before the tab closed.';
    assert.equal((await beginEditing(doc, 's1', 'The page still shows this.', 1, false, open)).text, draft);
    draft = 'The page still shows this.';
    assert.equal((await beginEditing(doc, 's1', 'The page still shows this.', 1, false, open)).text, 'Bo saved this a moment ago.');
  });

  test('a read that fails under the lock lets the lock go', async () => {
    api.docSections = async () => {
      throw new Error('offline');
    };
    await assert.rejects(beginEditing(doc, 's1', 'The page still shows this.', 1, false, open), /offline/);
    assert.deepEqual(calls, ['lock doc1 s1', 'unlock doc1 s1']);
  });

  test('an editor that closed while its lock was asked for lets the lock go, since none shows to free it', async () => {
    server.set('s1', 'Bo saved this a moment ago.');
    assert.equal(await beginEditing(doc, 's1', 'The page still shows this.', 1, false, () => false), undefined);
    assert.deepEqual(calls, ['lock doc1 s1', 'unlock doc1 s1']);
  });
});

describe('Editing sessions in client/src/docs.ts, of which a tab renews one (R-020)', () => {
  test('a closed editor that ends after a newer one took its section leaves that one the lock', async () => {
    const closed = await startEditing('doc1', 's1');
    let locked = () => {};
    api.lockSection = (docId: string, section: string) =>
      new Promise<void>((resolve) => {
        calls.push(`lock ${docId} ${section}`);
        locked = resolve;
      });
    const opening = startEditing('doc1', 's1');
    await stopEditing(closed);
    locked();
    const open = await opening;
    assert.deepEqual(calls, ['lock doc1 s1', 'lock doc1 s1']);
    await stopEditing(open);
    assert.deepEqual(calls, ['lock doc1 s1', 'lock doc1 s1', 'unlock doc1 s1']);
  });

  test('one that ends after a newer one took another section still frees its own', async () => {
    const closed = await startEditing('doc1', 's1');
    await startEditing('doc1', 's2');
    await stopEditing(closed);
    assert.deepEqual(calls, ['lock doc1 s1', 'lock doc1 s2', 'unlock doc1 s1']);
  });
});

describe('The docs behind a board in client/src/docs.ts (D-082)', () => {
  test('a column doc a teammate made since the last check-in takes the first card, and no second one is made', async () => {
    const listed = (id: string, createdAt: number) => ({
      id,
      conversationId: 1,
      createdBy: 2,
      createdAt,
      version: 1,
      updatedBy: 2,
      updatedAt: createdAt,
      locks: [],
      title: { id: createdAt, section: 'title', authorId: 2, createdAt, updatedAt: createdAt, envelope: 'title' },
    });
    store.set((s: object) => ({ ...s, conversations: { 1: { id: 1, type: 'channel', projectId: 10, general: true, keyId: 'k1', members: [] } }, docs: {} }));
    let docs = [listed('theirs', 5)];
    Object.assign(api, {
      bootstrap: async () => ({ docs }),
      createDoc: async (input: { id: string }) => {
        calls.push('create');
        return listed(input.id, 6);
      },
    });
    Object.assign(keyring, { openDoc: async () => ({ text: 'Roadmap', board: 'roadmap' }), sealingKey: async () => ({}), chatOfDoc: async () => 1, sealDoc: async () => 'sealed' });

    assert.equal((await createBoard(10, 'roadmap')).id, 'theirs');
    assert.deepEqual(calls, []);
    docs = [];
    assert.equal((await createBoard(10, 'roadmap')).board, 'roadmap');
    assert.deepEqual(calls, ['create'], 'with none on the server, the page makes it');
  });
});

describe('Proposals added in one go in client/src/docs.ts (D-116)', () => {
  test('each new card takes the next free number under the column lock, and one that cannot go on keeps waiting', async () => {
    const held = new Map<string, { text: string; pos: number }>([['s1', { text: '### D-3: Old\n\nStatus: Accepted.', pos: 1 }]]);
    store.set((s: object) => ({ ...s, conversations: { 1: { id: 1, type: 'channel', projectId: 10, keyId: 'k1', members: [] } } }));
    Object.assign(api, {
      docSections: async () => [...held].map(([section, content], i) => ({ id: i + 1, section, authorId: 1, createdAt: 1, updatedAt: 1, envelope: content })),
      saveSection: async (_doc: string, section: string, envelope: { text: string; pos: number }) => void held.set(section, envelope),
    });
    Object.assign(keyring, {
      openDoc: async (revision: { envelope: object }) => revision.envelope,
      sealingKey: async () => ({}),
      sealDoc: async (_key: object, _keyId: string, _head: object, content: object) => content,
    });
    const draft = (title: string, after?: string, verdict = 'clear') => ({ draft: { kind: 'D', title, body: `Why ${title}.`, verdict, checked: 'Read.', ...(after && { after }) } });
    const added: string[] = [];

    await addDrafts({ ...doc, board: 'decisions' }, [draft('First'), draft('Waits', 'A card nobody added'), draft('Clashes', undefined, 'conflict'), draft('Second')], async (item: { draft: { title: string } }, id: string) => {
      added.push(`${id} ${item.draft.title}`);
    });

    assert.deepEqual(added, ['D-4 First', 'D-5 Second'], 'two cards added together get different numbers');
    assert.deepEqual(
      [...held.values()].map((c) => c.text.split('\n')[0]),
      ['### D-3: Old', '### D-4: First', '### D-5: Second'],
    );
    assert.equal(calls.filter((c) => c === 'lock doc1 title').length, 2);
    assert.equal(calls.filter((c) => c === 'unlock doc1 title').length, 2);
  });

  test('a card that a teammate added while this page waited for the lock keeps its number (D-116)', async () => {
    const sections: object[] = [];
    store.set((s: object) => ({ ...s, conversations: { 1: { id: 1, type: 'channel', projectId: 10, keyId: 'k1', members: [] } } }));
    Object.assign(api, {
      lockSection: async () => void sections.push({ id: 1, section: 's1', authorId: 2, createdAt: 1, updatedAt: 1, envelope: { text: '### D-1: Theirs\n\nStatus: Accepted.', pos: 1 } }),
      docSections: async () => [...sections],
      saveSection: async () => undefined,
    });
    Object.assign(keyring, { openDoc: async (revision: { envelope: object }) => revision.envelope, sealingKey: async () => ({}), sealDoc: async () => 'sealed' });
    const body = withChecked('Mine', 'Why', { verdict: 'clear', checked: 'Read.', related: [] });
    assert.equal((await addCard({ ...doc, board: 'decisions' }, 's2', 'D', (id: string) => cardText(id, 'Mine', 'Proposed', body))).id, 'D-2');
  });
});

describe('A drafted change to a card in client/src/docs.ts (K-144)', () => {
  test('asks the server for nothing when its section is no card of the board, and changes the card when it is', async () => {
    const text = '### D-3: Old\n\nStatus: Accepted.\n\nWhy.';
    server.set('s1', text);
    store.set((s: object) => ({ ...s, conversations: { 1: { id: 1, type: 'channel', projectId: 10, keyId: 'k1', members: [] } } }));
    const saved: string[] = [];
    Object.assign(api, { saveSection: async (_doc: string, section: string, envelope: { text: string }) => void saved.push(`${section} ${envelope.text.split('\n')[0]}`) });
    Object.assign(keyring, { sealingKey: async () => ({}), sealDoc: async (_key: object, _keyId: string, _head: object, content: object) => content });
    const seen = await textHash(text);
    const change = (section: string) => ({ draft: { kind: 'D', title: 'New', body: 'Why now.', replaces: { card: 'D-3', doc: 'doc1', section, seen } } });
    const added: string[] = [];
    const add = (section: string) => addDrafts({ ...doc, board: 'decisions' }, [change(section)], async (_item: object, id: string) => void added.push(id));

    await add('../../../conversations/12/leave?');
    assert.deepEqual([calls, added], [[], []]);
    await add('s1');
    assert.deepEqual([calls, added, saved], [['lock doc1 s1', 'unlock doc1 s1'], ['D-3'], ['s1 ### D-3: New']]);
  });
});

describe('An agent asked in a chat to close, drop or reopen a card (K-418)', () => {
  const [ANN, BO] = [1, 2];
  const today = new Date().toISOString().slice(0, 10);
  const answer = (id: string, status?: string) => ({ kind: 'issue', title: 'Sums', body: 'Seen: here', replaces: id, sources: { files: [], decisions: [], cards: [id], pulls: [] }, verdict: 'clear', ...(status && { status }) });

  async function press(id: string, was: string, status: string | undefined, { owner = ANN, lines = '', reviewed = '' } = {}) {
    const words = [
      { by: owner, text: cardText(id, 'Sums', was, `${lines}Seen: here`), opened: true },
      ...(reviewed ? [{ by: BO, text: cardText(id, 'Sums', was, `${reviewed}\n\nSeen: here`), opened: undefined }] : []),
    ];
    const saved: string[] = [];
    store.set((s: object) => ({
      ...s,
      me: { id: ANN, username: 'ann', displayName: 'Ann', agentOwner: null },
      users: { [BO]: { id: BO, username: 'bo', displayName: 'Bo', agentOwner: null } },
      projects: { 10: { id: 10, memberIds: [ANN, BO] } },
      conversations: { 1: { id: 1, type: 'channel', projectId: 10, keyId: 'k1', members: [] } },
    }));
    Object.assign(api, {
      docWords: async () => words.map(({ by }, i) => ({ id: i + 1, section: 's1', authorId: by, createdAt: i, updatedAt: i, envelope: i })),
      saveSection: async (_doc: string, _section: string, envelope: { text: string }) => void saved.push(envelope.text),
    });
    Object.assign(keyring, {
      sealingKey: async () => ({}),
      openDoc: async ({ envelope }: { envelope: number }) => ({ text: words[envelope]!.text, pos: 1, opened: words[envelope]!.opened }),
      sealDoc: async (_key: object, _keyId: string, _head: object, content: object) => content,
    });
    const draft = draftOf(answer(id, status), { [id]: { doc: 'doc1', section: 's1', hash: await textHash(words.at(-1)!.text) } }, new Set([id]));
    const added: string[] = [];
    await addDrafts({ ...doc, board: 'roadmap' }, [{ draft }], async (_item: object, card: string) => void added.push(card));
    assert.deepEqual([added, saved.length], [[id], 1]);
    return readCard(saved[0]!)!.status;
  }

  test('the card gets the status the owner asked for, and keeps its own when they asked for none', async () => {
    assert.equal(await press('K-7', 'Ready', 'Done'), `Done on ${today}`);
    assert.equal(await press('R-7', 'Idea', 'Dropped'), `Dropped on ${today}`);
    assert.equal(await press('K-7', 'Done on 2026-12-01', 'Open'), 'Open');
    assert.equal(await press('R-7', 'Dropped on 2026-12-01', 'Open'), 'Idea', 'an idea starts again as one');
    assert.equal(await press('K-7', 'Ready', undefined), 'Ready');
  });

  test('a decision and a new card take none, and the form refuses what follows a check or a run', () => {
    const seen = { 'D-3': { doc: 'doc1', section: 's1', hash: 'h' } };
    assert.equal(draftOf(answer('D-3', 'Done'), seen, new Set())!.status, undefined);
    assert.equal(draftOf(answer('', 'Done'), {}, new Set())!.status, undefined);
    for (const status of ['Done', 'Dropped', 'Open']) assert.equal(fits(DRAFTS, [answer('K-7', status)]), undefined);
    for (const status of ['Ready', 'Running', 'In review']) assert.match(fits(DRAFTS, [answer('K-7', status)])!, /status: expected one of/);
  });

  test('a card its owner did not close stays as it is, and the page says why', async () => {
    await assert.rejects(press('K-7', 'Ready', 'Done', { owner: BO }), /Only Bo, who opened K-7, can/);
    await assert.rejects(press('K-7', 'Ready', 'Dropped', { owner: BO }), /Only Bo, who opened K-7, can/);
    assert.equal(await press('K-7', 'Ready', 'Open', { owner: BO }), 'Open', 'anyone may open it again');
  });

  test('a card in review closes only after an approval, as its Close button does', async () => {
    const ask = 'Review: @bo Review required. Asked by @ann 2026-12-01.\n\n';
    await assert.rejects(press('K-7', 'In review', 'Done', { lines: ask }), /needs an approval/);
    assert.equal(await press('K-7', 'In review', 'Done', { lines: ask, reviewed: 'Review: @bo Approved 2026-12-02.' }), `Done on ${today}`);
    assert.equal(await press('K-7', 'In review', 'Dropped', { lines: ask }), `Dropped on ${today}`);
  });
});

describe('Only a card a check cleared goes on the board, in client/src/docs.ts (R-089)', () => {
  test('a card no check cleared takes no number, saves nothing and lets the column lock go', async () => {
    const saved: string[] = [];
    store.set((s: object) => ({ ...s, conversations: { 1: { id: 1, type: 'channel', projectId: 10, keyId: 'k1', members: [] } } }));
    Object.assign(api, { docSections: async () => [], saveSection: async (_doc: string, section: string) => void saved.push(section) });
    Object.assign(keyring, { sealingKey: async () => ({}), sealDoc: async (_key: object, _keyId: string, _head: object, content: object) => content });
    const decisions = { ...doc, board: 'decisions' };
    const add = (body: string) => addCard(decisions, 's1', 'D', (id: string) => cardText(id, 'Bug', 'Proposed', body));
    const check = (verdict: string, related: Array<{ id: string }> = []) => withChecked('Bug', 'Seen: here', { verdict, checked: 'Read.', related });

    await assert.rejects(add('Seen: here'), /No agent’s check read this card/, 'typed by hand');
    await assert.rejects(add(check('clear').replace('here', 'there')), /No agent’s check read this card/, 'edited after its check');
    await assert.rejects(add(check('conflict', [{ id: 'D-5' }])), /goes against D-5/);
    await assert.rejects(add(check('duplicate', [{ id: 'D-2' }])), /repeats D-2/);
    assert.deepEqual(saved, []);
    assert.deepEqual(calls, Array(4).fill(['lock doc1 title', 'unlock doc1 title']).flat(), 'each refusal lets the lock go');

    assert.equal((await add(check('clear'))).id, 'D-1', 'a new check that says clear lifts it');
    assert.deepEqual(saved, ['s1']);
  });
});

describe('An earlier version brought back in client/src/docs.ts (the card-review decision)', () => {
  test('a Roadmap card keeps the review lines that stand, as a hand edit does', async () => {
    const card = (status: string, review?: string) => `### R-5: Search\n\nStatus: ${status}.\n\n${review ? `${review}\n\n` : ''}Find messages.`;
    const asked = 'Review: @dan Changes requested 2026-11-13: Fix the tests.';
    const words: Array<[number, object]> = [
      [1, { text: card('Ready'), pos: 1, opened: true }],
      [1, { text: card('In review'), pos: 1 }],
      [2, { text: card('In review', asked), pos: 1 }],
    ];
    store.set((s: object) => ({
      ...s,
      me: { id: 1, username: 'ann', displayName: 'Ann', agentOwner: null },
      users: { 2: { id: 2, username: 'dan', displayName: 'Dan', agentOwner: null } },
      projects: { 10: { id: 10, memberIds: [1, 2], ownerId: 1 } },
      conversations: { 1: { id: 1, type: 'channel', projectId: 10, keyId: 'k1', members: [] } },
    }));
    const saved: string[] = [];
    Object.assign(api, {
      docWords: async () => words.map(([authorId, content], i) => ({ id: i + 1, section: 's1', authorId, createdAt: 1, updatedAt: 1, envelope: content })),
      saveSection: async (_doc: string, _section: string, envelope: { text: string }) => void saved.push(envelope.text),
    });
    Object.assign(keyring, {
      openDoc: async (revision: { envelope: object }) => revision.envelope,
      sealingKey: async () => ({}),
      sealDoc: async (_key: object, _keyId: string, _head: object, content: object) => content,
    });
    const roadmap = { ...doc, board: 'roadmap' };

    await restoreSection(roadmap, { id: 's1', pos: 1 }, card('Ready'));
    await restoreSection(roadmap, { id: 's1', pos: 1 }, card('Ready', 'Review: @dan Approved 2026-11-10.'));
    assert.deepEqual(saved, [card('Ready', asked), card('Ready', asked)], 'neither dropped nor an old one revived');
    assert.deepEqual(calls, ['lock doc1 s1', 'unlock doc1 s1', 'lock doc1 s1', 'unlock doc1 s1']);
    await restoreSection(doc, { id: 's1', pos: 1 }, card('Ready'));
    assert.equal(saved.at(-1), card('Ready'), 'a section of any other doc comes back as it was');
  });
});

describe('The section editor in client/src/components/DocView.tsx', () => {
  test('Escape while an input method composes text leaves the editor open, and Escape after it cancels', async () => {
    const { createElement } = React;
    let keyDown = (_event: object) => {};
    Object.assign(globalThis, {
      React: {
        ...React,
        createElement: (type: unknown, props: { onKeyDown?: typeof keyDown } | null, ...children: unknown[]) => {
          if (type === 'div' && props?.onKeyDown) keyDown = props.onKeyDown;
          return (createElement as (...args: unknown[]) => unknown)(type, props, ...children);
        },
      },
    });
    const { SectionEditor } = await import(docView);
    const session = await startEditing('doc1', 's1');
    let closed = 0;
    const editing = { id: 's1', pos: 1, saved: 'Hello', text: 'Hello', isNew: false, session };
    renderToStaticMarkup(createElement(SectionEditor, { doc, editing, onClose: () => closed++ }));
    const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

    keyDown({ key: 'Escape', nativeEvent: { isComposing: true } });
    await settle();
    assert.deepEqual([closed, calls], [0, ['lock doc1 s1']]);
    keyDown({ key: 'Escape', nativeEvent: { isComposing: false } });
    await settle();
    assert.deepEqual([closed, calls], [1, ['lock doc1 s1', 'unlock doc1 s1']]);
  });
});
