import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { AGENT_LEVEL, ASK_WAIT_MS, forksChats, harnessRow, LIMITS, listsSessions, MAX_AGENT_LEVEL, publishesBranches, queuesReplies, resumesLater, showsChanges, steersTurns, takesSchedules, worksApart, type HarnessState } from '../shared/types.ts';
import { readPrompt, readRun } from '../shared/e2ee.ts';

const clientAgents = '../client/src/agents.ts';
const { agentOf, answerDrafts, canSendNow, draftsAhead, forkAt, freePrefix, laterLine, limitResets, mentioned, pinnedFirst, replyBlock, sessionCodes, proposalsWaiting, searchThreads, seatFor, snoozeChoices, snoozedUntil, startsAt, threadCard, threadGroup, threadPull, threadsOf, threadTitle, THREAD_TTL_MS, tickedSkills, unsentNotes, waitingProposals, workspacesOf } = await import(clientAgents);

const ME = 1;
const AGENT = 2;
let id = 0;
const say = (senderId: number, prompt: object, clientId = `c${++id}`, createdAt = id) => ({
  id,
  conversationId: 9,
  senderId,
  clientId,
  createdAt,
  security: 'encrypted',
  text: '',
  prompt,
});

describe('Conversations with an agent in client/src/agents.ts (D-102, D-103)', () => {
  test('a draft counts the new cards of its kind before it in its answer that wait still (K-1)', () => {
    const prompt = say(ME, { kind: 'prompt', sentAt: 1, project: 4 }, 'k1');
    const card = (kind: string, clientId: string, replaces?: object) => say(AGENT, { kind: 'answer', to: 'k1', card: { kind, title: clientId, body: '', ...(replaces && { replaces }) } }, clientId);
    const earlier = card('K', 'old');
    const text = say(AGENT, { kind: 'answer', to: 'k1' });
    const drafts = [card('K', 'a'), card('R', 'b'), card('K', 'c', { card: 'K-3' }), card('K', 'd'), card('K', 'e')];
    const [thread] = threadsOf([prompt, earlier, text, ...drafts], ME, AGENT, {}, 100);
    assert.deepEqual(drafts.map((m, i) => draftsAhead(thread, m, 'KRKKK'[i])), [0, 0, 1, 1, 2], 'not past the text, a change or another kind');
    thread.added.a = 'K-1';
    assert.equal(draftsAhead(thread, drafts[4], 'K'), 1, 'an added draft is on the board already');
  });

  test("one press takes the newest answer's drafts that wait still, in the agent's order (R-111)", () => {
    const prompt = say(ME, { kind: 'prompt', sentAt: 1, project: 4 }, 'w1');
    const card = (clientId: string) => say(AGENT, { kind: 'answer', to: 'w1', card: { kind: 'K', title: clientId, body: '' } }, clientId);
    const text = () => say(AGENT, { kind: 'answer', to: 'w1' });
    const [thread] = threadsOf([prompt, text(), card('older'), text(), card('contract'), card('uses')], ME, AGENT, {}, 100);
    const titles = () => answerDrafts(thread).map((d: { draft: { title: string } }) => d.draft.title);
    assert.deepEqual(titles(), ['contract', 'uses'], "not the earlier answer's draft");
    thread.added.contract = 'K-6';
    assert.deepEqual(titles(), ['uses'], 'an added draft is on the board already');
    assert.deepEqual(answerDrafts(threadsOf([prompt, text()], ME, AGENT, {}, 100)[0]), []);
  });

  test('a prompt and what names it make one conversation, whose state follows the newest turn', () => {
    const prompt = say(ME, { kind: 'prompt', repo: 'team/app', sentAt: 1 }, 'p1');
    const answer = say(AGENT, { kind: 'answer', to: 'p1' });
    const [thread] = threadsOf([prompt, answer], ME, AGENT, {}, 100);
    assert.equal(thread.root, 'p1');
    assert.equal(thread.repo, 'team/app');
    assert.deepEqual(thread.messages, [prompt, answer]);
    assert.equal(thread.state, 'answered');
    const reply = say(ME, { kind: 'reply', to: 'p1', sentAt: 2 });
    assert.equal(threadsOf([prompt, answer, reply], ME, AGENT, {}, 100)[0].state, 'working');
    const cancel = say(ME, { kind: 'cancel', to: 'p1', sentAt: 3 });
    assert.equal(threadsOf([prompt, answer, reply, cancel], ME, AGENT, {}, 100)[0].state, 'working', 'until the agent says it stopped');
    const stopped = say(AGENT, { kind: 'failed', to: 'p1' });
    assert.equal(threadsOf([prompt, answer, reply, cancel, stopped], ME, AGENT, {}, 100)[0].state, 'failed');
  });

  test("a session's steps are no message of the thread and move nothing, and only its agent's count (R-072)", () => {
    const prompt = say(ME, { kind: 'prompt', repo: 'team/app', sentAt: 1 }, 'p2', 1);
    const step = { kind: 'command', title: 'npm test', at: 5 };
    const steps = say(AGENT, { kind: 'events', to: 'p2', events: [step] }, 'e1', 50);
    const forged = say(ME, { kind: 'events', to: 'p2', events: [step] }, 'e2', 60);
    const [thread] = threadsOf([prompt, steps, forged], ME, AGENT, {}, 100);
    assert.deepEqual(thread.messages, [prompt]);
    assert.deepEqual(thread.steps, [{ id: steps.id, at: 50, events: [step] }]);
    assert.equal(thread.last, 1, 'a step does not move the thread up the list');
    assert.equal(thread.state, 'working');
    const about = say(AGENT, { kind: 'events', to: 'p2', events: [], about: { model: 'm', context: 5 } }, 'e3', 70);
    const later = say(AGENT, { kind: 'events', to: 'p2', events: [], about: { context: 9 } }, 'e4', 80);
    assert.deepEqual(threadsOf([prompt, about, later], ME, AGENT, {}, 100)[0].about, { model: 'm', context: 9 });
    const handed = say(ME, { kind: 'reply', to: 'p2', sentAt: 90, handover: { harness: 'Codex', summary: 'Go on.' } }, 'h1', 90);
    const [after] = threadsOf([prompt, about, later, handed], ME, AGENT, {}, 100);
    assert.deepEqual([after.harness, after.about], ['Codex', undefined]);
  });

  test('steps after an answer are a turn the agent started on its own, which works until its answer; a fix round drops the watch (R-123)', () => {
    const prompt = say(ME, { kind: 'prompt', repo: 'team/app', sentAt: 1 }, 'p9', 1);
    const answer = say(AGENT, { kind: 'answer', to: 'p9' }, 'a9', 2);
    const tasks = say(AGENT, { kind: 'events', to: 'p9', events: [], about: { tasks: ['Run the tests'] } }, 'e9', 3);
    const step = say(AGENT, { kind: 'events', to: 'p9', events: [{ kind: 'task', title: 'Background command "Run the tests" completed (exit code 0)', at: 4 }], about: { tasks: [] } }, 'e10', 4);
    const later = say(AGENT, { kind: 'answer', to: 'p9' }, 'a10', 5);
    const state = (...rest: object[]) => threadsOf([prompt, answer, ...rest], ME, AGENT, {}, 100)[0];
    assert.deepEqual([state(tasks).state, state(tasks).about], ['answered', { tasks: ['Run the tests'] }], 'a task alone moves nothing');
    assert.equal(state(tasks, step).state, 'working');
    assert.deepEqual([state(tasks, step, later).state, state(tasks, step, later).about, state(tasks, step, later).messages.length], ['answered', { tasks: [] }, 3], 'its answer is a message of its own, not a part of the first');
    const sayRun = (senderId: number, run: object) => ({ ...say(senderId, {}, `w${++id}`), prompt: null, run });
    const request = sayRun(ME, { kind: 'request', card: 'K-7', title: 'Sums', docId: 'd', section: 's', runtime: AGENT, repo: 'team/app', sentAt: 1, hash: 'h' });
    const done = sayRun(AGENT, { kind: 'done', request: request.id, pull: { repo: 'team/app', number: 4 } });
    const watch = say(AGENT, { kind: 'events', to: request.clientId, events: [], about: { watch: 'Draft · Checks: 1 failed' } });
    const card = (...rest: object[]) => threadsOf([request, done, watch, ...rest], ME, AGENT, {}, 100)[0];
    assert.deepEqual([card().state, card().about], ['draft', { watch: 'Draft · Checks: 1 failed' }]);
    assert.deepEqual(card(sayRun(AGENT, { kind: 'fixing', request: request.id })).about, {});
  });

  test("a long answer's parts show as one message, which keeps the first part's id", () => {
    const prompt = say(ME, { kind: 'prompt', repo: 'team/app', sentAt: 1 }, 'p1');
    const one = { ...say(AGENT, { kind: 'answer', to: 'p1' }), text: 'Line one\n' };
    const two = { ...say(AGENT, { kind: 'answer', to: 'p1' }), text: 'line two' };
    const [thread] = threadsOf([prompt, one, two], ME, AGENT, {}, 100);
    assert.equal(thread.messages.length, 2);
    assert.deepEqual([thread.messages[1].id, thread.messages[1].text], [one.id, 'Line one\nline two']);
  });

  test('a prompt or reply that did not send leaves the conversation Not sent, not Working', () => {
    const prompt = say(ME, { kind: 'prompt', repo: 'team/app', sentAt: 1 }, 'p1');
    assert.equal(threadsOf([prompt], ME, AGENT, { p1: 'failed' }, 100)[0].state, 'unsent');
    assert.equal(threadsOf([prompt], ME, AGENT, { p1: 'sending' }, 100)[0].state, 'working');
    const answer = say(AGENT, { kind: 'answer', to: 'p1' });
    const reply = say(ME, { kind: 'reply', to: 'p1', sentAt: 2 }, 'r1');
    assert.equal(threadsOf([prompt, answer, reply], ME, AGENT, { r1: 'failed' }, 100)[0].state, 'unsent');
  });

  test('a card draft stays a message of its own, and only the owner notes it was added (D-104)', () => {
    const prompt = say(ME, { kind: 'prompt', repo: 'team/app', sentAt: 1 }, 'p1');
    const answer = { ...say(AGENT, { kind: 'answer', to: 'p1' }), text: 'Here it is.' };
    const draft = { ...say(AGENT, { kind: 'answer', to: 'p1', card: { kind: 'K', title: 'Bug', body: 'Seen: here.' } }, 'd1'), text: 'Card draft: Bug' };
    const theirs = { ...say(AGENT, {}), prompt: null, added: { to: 'p1', draft: 'd1', card: 'K-9' } };
    const mine = { ...say(ME, {}), prompt: null, added: { to: 'p1', draft: 'd1', card: 'K-3' } };
    const [thread] = threadsOf([prompt, answer, draft, theirs, mine], ME, AGENT, {}, 100);
    assert.deepEqual(thread.messages, [prompt, answer, draft]);
    assert.deepEqual(thread.added, { d1: 'K-3' });
  });

  test("a card's run makes a conversation of its own, whose state follows the agent's reports (D-105)", () => {
    const sayRun = (senderId: number, run: object, createdAt = ++id) => ({ ...say(senderId, {}, `r${id}`, createdAt), prompt: null, run });
    const request = sayRun(ME, { kind: 'request', card: 'K-7', title: 'Sums', docId: 'd', section: 's', runtime: AGENT, repo: 'team/app', sentAt: 1, hash: 'h' });
    const state = (...rest: object[]) => threadsOf([request, ...rest], ME, AGENT, {}, 100)[0];
    assert.deepEqual([state().kind, state().state, state().repo, state().request], ['card', 'working', 'team/app', request.id]);
    const claimed = sayRun(AGENT, { kind: 'claimed', request: request.id });
    const done = sayRun(AGENT, { kind: 'done', request: request.id, pull: { repo: 'team/app', number: 4 } });
    const review = sayRun(AGENT, { kind: 'review', request: request.id, note: 'Bob asked for changes' });
    const go = sayRun(ME, { kind: 'fix', request: request.id, sentAt: 2 });
    const ended = sayRun(AGENT, { kind: 'ended', request: request.id, note: 'it was merged' });
    assert.equal(state(claimed, done).state, 'draft');
    const [ahead, asks] = [{ ...sayRun(AGENT, { kind: 'note', request: request.id, more: true }), text: 'Before I start, ' }, { ...sayRun(AGENT, { kind: 'planned', request: request.id }), text: 'I ask you.' }];
    assert.deepEqual([state(claimed, ahead).state, state(claimed, ahead, asks).messages.map((m: { text: string }) => m.text), state(claimed, ahead, asks).state], ['working', ['', '', 'Before I start, I ask you.'], 'planned']);
    assert.equal(state(claimed, done, review).state, 'waiting');
    assert.equal(state(claimed, done, review, go).state, 'working');
    assert.equal(state(claimed, done, ended).state, 'done');
    assert.equal(state(claimed, sayRun(AGENT, { kind: 'failed', request: request.id })).state, 'unfinished');
    const progress = sayRun(AGENT, { kind: 'progress', request: request.id, note: 'Run the tests' });
    assert.deepEqual([state(claimed, progress).state, state(claimed, progress).progress, state(claimed, progress).messages.length], ['working', 'Run the tests', 2]);
    assert.equal(state(claimed, progress, sayRun(AGENT, { kind: 'paused', request: request.id })).progress, undefined);
    assert.equal(state(claimed, sayRun(AGENT, { kind: 'paused', request: request.id })).state, 'paused');
    const overlap = sayRun(AGENT, { kind: 'overlap', request: request.id, waits: 'R-11' });
    assert.deepEqual(
      [state(claimed, overlap).state, state(claimed, overlap, sayRun(AGENT, { kind: 'fixing', request: request.id })).state, state(claimed, overlap, sayRun(AGENT, { kind: 'failed', request: request.id })).state],
      ['waiting', 'working', 'unfinished'],
      'a run waiting on an overlap waits for its choosers, not works (K-15)',
    );
    const shot = sayRun(AGENT, { kind: 'note', request: request.id });
    assert.deepEqual([state(claimed, shot).state, state(claimed, done, shot).state, state(claimed, done, shot).messages.at(-1)], ['working', 'draft', shot]);
    assert.equal(state(claimed, sayRun(AGENT, { kind: 'planned', request: request.id, note: 'Fix sum.js.' })).state, 'planned');
    assert.equal(state(claimed, done, sayRun(AGENT, { kind: 'failed', request: request.id })).state, 'draft');
    const unsentGo = sayRun(ME, { kind: 'fix', request: request.id, sentAt: 3 });
    assert.equal(threadsOf([request, claimed, done, unsentGo], ME, AGENT, { [unsentGo.clientId]: 'failed' }, 100)[0].state, 'unsent');
    assert.equal(state(sayRun(ME, { kind: 'done', request: request.id })).state, 'working');
    assert.equal(threadsOf([request], ME, AGENT, {}, 1 + THREAD_TTL_MS + 1)[0].state, 'working');
  });

  test("a card's run names its card on its board, and a question names none (the card-run-in-peek decision)", () => {
    const request = { ...say(ME, {}, 'r0'), prompt: null, run: { kind: 'request', card: 'K-7', title: 'Sums', docId: 'd', section: 's', runtime: AGENT, repo: 'team/app', sentAt: 1, hash: 'h' } };
    const [run] = threadsOf([request], ME, AGENT, {}, 100);
    const [asked] = threadsOf([say(ME, { kind: 'prompt', sentAt: 1, project: 4 }, 'q0')], ME, AGENT, {}, 100);
    const docs = { d: { conversationId: 3 } };
    const conversations = { 3: { projectId: 4 } };
    assert.deepEqual(threadCard(run, docs, conversations), { projectId: 4, docId: 'd', section: 's' });
    assert.equal(threadCard(run, {}, conversations), undefined, 'a board the page does not hold');
    assert.equal(threadCard(asked, docs, conversations), undefined);
  });

  test("a conversation's title is a card by its id and title, and a question by all its words", () => {
    const request = { ...say(ME, {}, 'r1'), prompt: null, text: 'Run K-7: Sums', run: { kind: 'request', card: 'K-7', title: 'Sums', docId: 'd', section: 's', runtime: AGENT, repo: 'team/app', sentAt: 1, hash: 'h' } };
    const question = { ...say(ME, { kind: 'prompt', sentAt: 1 }, 'q1'), text: 'Run these as four commands' };
    assert.equal(threadTitle(threadsOf([request], ME, AGENT, {}, 100)[0]), 'K-7: Sums');
    assert.equal(threadTitle(threadsOf([question], ME, AGENT, {}, 100)[0]), 'Run these as four commands');
  });

  test('a run or a question waits for the owner while the laptop has no copy, and works once they have it cloned (R-036)', () => {
    const sayRun = (senderId: number, run: object) => ({ ...say(senderId, {}, `r${++id}`), prompt: null, run });
    const request = sayRun(ME, { kind: 'request', card: 'K-7', title: 'Sums', docId: 'd', section: 's', runtime: AGENT, repo: 'team/app', sentAt: 1, hash: 'h' });
    const offer = sayRun(AGENT, { kind: 'nocopy', request: request.id });
    const run = (...rest: object[]) => threadsOf([request, ...rest], ME, AGENT, {}, 100)[0].state;
    assert.deepEqual([run(offer), run(offer, sayRun(ME, { kind: 'clone', request: request.id, repo: 'team/app', sentAt: 2 }))], ['waiting', 'working']);
    const prompt = say(ME, { kind: 'prompt', repo: 'team/app', sentAt: 1 }, 'p9');
    const turn = (...rest: object[]) => threadsOf([prompt, ...rest], ME, AGENT, {}, 100)[0].state;
    const clone = say(ME, { kind: 'clone', to: 'p9', repo: 'team/app', sentAt: 2 });
    assert.deepEqual([turn(say(AGENT, { kind: 'nocopy', to: 'p9' })), turn(say(AGENT, { kind: 'nocopy', to: 'p9' }), clone, say(AGENT, { kind: 'note', to: 'p9' }))], ['waiting', 'working']);
  });

  test('a question names its project, and one about the board alone names no repository (R-038)', () => {
    const [thread] = threadsOf([say(ME, { kind: 'prompt', sentAt: 1, project: 4 }, 'b1')], ME, AGENT, {}, 100);
    assert.deepEqual([thread.project, thread.repo], [4, '']);
  });

  test("a board shows the proposals for its project, from any repository, that wait for the owner's go (K-72, R-047, D-191)", () => {
    const propose = (clientId: string, project: number, repo: string) => ({ ...say(AGENT, {}, clientId), prompt: null, board: { kind: 'proposal', project, repo, card: { kind: 'K', title: clientId, body: '' } } });
    const proposals = [propose('a', 4, 'team/app'), propose('b', 4, 'Team/App'), propose('c', 5, 'team/app'), propose('d', 4, 'team/web')];
    const waiting = (...rest: object[]) => waitingProposals(threadsOf([...proposals, ...rest], ME, AGENT, {}, 100), 4).map((p: { thread: { root: string } }) => p.thread.root).sort();
    assert.deepEqual(waiting(), ['a', 'b', 'd'], 'its project, from any repository');
    const [first] = waitingProposals(threadsOf(proposals, ME, AGENT, {}, 100), 4);
    assert.deepEqual([first.message.clientId, first.draft], [first.thread.root, { kind: 'K', title: first.thread.root, body: '' }], 'with the message and the draft the board shows');
    assert.deepEqual(waiting({ ...say(ME, {}), prompt: null, added: { to: 'a', draft: 'a', card: 'K-9' } }), ['b', 'd'], 'an added draft no longer waits');
    assert.deepEqual(waiting({ ...say(AGENT, {}), prompt: null, added: { to: 'b', draft: 'b', card: 'K-9' } }), ['a', 'b', 'd'], 'only the owner adds');
  });

  test('the owner dismisses a proposal, and a newer copy of the same card or change replaces an older one', () => {
    const propose = (clientId: string, card: object) => ({ ...say(AGENT, {}, clientId, ++id), prompt: null, board: { kind: 'proposal', project: 4, repo: 'team/app', card: { body: '', ...card } } });
    const note = (senderId: number, to: string) => ({ ...say(senderId, {}), prompt: null, dismissed: { to } });
    const waiting = (...messages: object[]) => waitingProposals(threadsOf(messages, ME, AGENT, {}, 100), 4).map((p: { thread: { root: string } }) => p.thread.root);
    const one = propose('a', { kind: 'K', title: 'Bug' });
    assert.deepEqual(waiting(one, note(ME, 'a')), [], "the owner's note ends the wait");
    assert.deepEqual(waiting(one, note(AGENT, 'a')), ['a'], 'only the owner dismisses');
    assert.equal(threadsOf([one, note(ME, 'a')], ME, AGENT, {}, 100)[0].state, 'ended');
    assert.equal(proposalsWaiting(threadsOf([one, note(ME, 'a')], ME, AGENT, {}, 100)), 0);
    const change = (clientId: string, title: string) => propose(clientId, { kind: 'R', title, replaces: { card: 'R-47', doc: 'd', section: 's', seen: 'h' } });
    const added = { ...say(ME, {}), prompt: null, added: { to: 'c3', draft: 'c3', card: 'R-47' } };
    assert.deepEqual(waiting(change('c1', 'Old'), change('c2', 'Older'), change('c3', 'New'), added), [], 'older changes to a card wait no longer once a newer one is added');
    assert.deepEqual(waiting(change('c4', 'Old'), change('c5', 'New')), ['c5'], 'only the newest change waits');
    assert.deepEqual(waiting(propose('d1', { kind: 'K', title: 'Bug' }), propose('d2', { kind: 'K', title: ' bug ' }), propose('d3', { kind: 'R', title: 'Bug' })).sort(), ['d2', 'd3'], 'a copy with the same kind and title');
  });

  test("the owner's note settles or unsettles a session, until a newer turn (D-253)", () => {
    const note = (senderId: number, to: string, undo = false) => ({ ...say(senderId, {}), prompt: null, dismissed: { to, ...(undo && { undo }) } });
    const prompt = say(ME, { kind: 'prompt', sentAt: 1 }, 'q1');
    const answer = say(AGENT, { kind: 'answer', to: 'q1' });
    const group = (...messages: object[]) => threadGroup(threadsOf(messages, ME, AGENT, {}, 100)[0], false);
    assert.equal(group(prompt, answer, note(ME, 'q1')), 'settled');
    assert.equal(group(prompt, answer, note(AGENT, 'q1')), 'done', 'only the owner settles');
    assert.equal(group(prompt, answer, note(ME, 'q1'), note(ME, 'q1', true)), 'done', 'the newest note wins');
    assert.equal(group(prompt, answer, note(ME, 'q1'), say(ME, { kind: 'reply', to: 'q1', sentAt: 2 })), 'working', 'a reply opens it again');
    const old = threadsOf([prompt, answer, note(ME, 'q1', true)], ME, AGENT, {}, 100 + THREAD_TTL_MS)[0];
    assert.deepEqual([old.state, threadGroup(old, true)], ['ended', 'done'], 'unsettling outlasts its end and a merged pull request');
    const ask = { ...say(AGENT, {}, 'a1'), prompt: null, permit: { kind: 'question', to: 'q1' } };
    assert.equal(group(prompt, ask, note(ME, 'q1')), 'settled', 'a session waiting for the owner settles too');
    const request = { ...say(ME, {}, 'r1'), prompt: null, run: { kind: 'request', card: 'K-7', title: 'Sums', docId: 'd', section: 's', runtime: AGENT, repo: 'team/app', sentAt: 1, hash: 'h' } };
    const failed = { ...say(AGENT, {}), prompt: null, run: { kind: 'failed', request: request.id } };
    assert.equal(group(request, failed, note(ME, 'r1')), 'settled');
    const run = (senderId: number, kind: string) => ({ ...say(senderId, {}), prompt: null, run: { kind, request: request.id, sentAt: 1 } });
    const unanswered = [request, run(AGENT, 'done'), run(AGENT, 'failed'), run(ME, 'fix'), run(ME, 'cancel')];
    assert.equal(group(...unanswered), 'working');
    assert.equal(group(...unanswered, note(ME, 'r1')), 'settled', 'a run whose agent never answers');
    assert.equal(group(...unanswered, run(AGENT, 'ended')), 'settled', 'the agent says it holds the run no more (K-162)');
    const paused = [request, run(AGENT, 'paused')];
    const stopped = [request, run(ME, 'cancel'), run(AGENT, 'paused')];
    assert.deepEqual([group(...paused), group(...stopped)], ['waiting', 'waiting'], 'a run that paused by itself, and one its owner stopped (K-168)');
    assert.deepEqual([group(...paused, note(ME, 'r1')), group(...stopped, note(ME, 'r1'))], ['settled', 'settled']);
  });

  test('a pinned chat stands first in its group and never settles by itself (R-35, D-403)', () => {
    const pin = (to: string, pinned: boolean) => ({ ...say(ME, {}), prompt: null, mark: { to, pinned } });
    const chat = (root: string) => [say(ME, { kind: 'prompt', sentAt: 1 }, root), say(AGENT, { kind: 'answer', to: root })];
    const messages = [...chat('i1'), ...chat('i2'), ...chat('i3')];
    const order = (...notes: object[]) => pinnedFirst(threadsOf([...messages, ...notes], ME, AGENT, {}, 100)).map((t: { root: string }) => t.root);
    assert.deepEqual(order(), ['i3', 'i2', 'i1']);
    assert.deepEqual(order(pin('i1', true)), ['i1', 'i3', 'i2'], 'the others stay newest first');
    assert.deepEqual(order(pin('i1', true), pin('i1', false)), ['i3', 'i2', 'i1']);
    const old = chat('i4');
    const group = (merged: boolean, ...notes: object[]) => {
      const [thread] = threadsOf([...old, ...notes], ME, AGENT, {}, id + THREAD_TTL_MS + 1);
      return [thread.state, threadGroup(thread, merged)];
    };
    assert.deepEqual(group(false), ['ended', 'settled']);
    assert.deepEqual(group(true, pin('i4', true)), ['ended', 'done'], 'after its day, and once its pull request merged');
    assert.deepEqual(group(false, pin('i4', true), pin('i4', false)), ['ended', 'settled']);
    assert.deepEqual(group(false, pin('i4', true), { ...say(ME, {}), prompt: null, dismissed: { to: 'i4' } }), ['ended', 'settled'], 'its owner still settles it');
  });

  test('a snoozed chat stands in Settled until its time, or until a turn that needs its owner (R-35, D-403)', () => {
    const UNTIL = 5_000;
    const snooze = (until: number, to = 'z1') => ({ ...say(ME, {}), prompt: null, mark: { to, until } });
    const settle = (undo = false) => ({ ...say(ME, {}), prompt: null, dismissed: { to: 'z1', ...(undo && { undo: true }) } });
    const prompt = say(ME, { kind: 'prompt', sentAt: 1 }, 'z1');
    const answer = say(AGENT, { kind: 'answer', to: 'z1' });
    const at = (now: number, ...messages: object[]) => {
      const [thread] = threadsOf(messages, ME, AGENT, {}, now);
      return [threadGroup(thread, false, now), snoozedUntil(thread, now)];
    };
    const [snoozed, back] = [UNTIL - 1, UNTIL];
    assert.deepEqual(at(snoozed, prompt, answer, snooze(UNTIL)), ['settled', UNTIL]);
    assert.deepEqual(at(back, prompt, answer, snooze(UNTIL)), ['done', undefined]);
    assert.deepEqual(at(snoozed, prompt, answer, snooze(UNTIL), snooze(0)), ['done', undefined], 'its owner ends it');
    assert.deepEqual(at(snoozed, prompt, snooze(UNTIL)), ['settled', UNTIL], 'while the agent works, too');

    const later = id + 3 * THREAD_TTL_MS;
    assert.deepEqual([at(later - 1, prompt, answer, snooze(later)), at(later, prompt, answer, snooze(later))], [['settled', later], ['done', undefined]], 'one that ended during the snooze comes back to Done');
    assert.deepEqual([at(back, prompt, answer, settle(), snooze(UNTIL)), at(back, prompt, answer, snooze(UNTIL), settle())], [['done', undefined], ['settled', undefined]], 'the newest of a snooze and a settle counts');
    assert.deepEqual(at(snoozed, prompt, answer, snooze(UNTIL), settle(), settle(true)), ['done', undefined]);

    const permit = (senderId: number, fields: object, clientId: string) => ({ ...say(senderId, {}, clientId), prompt: null, permit: fields });
    const ask = permit(AGENT, { kind: 'question', to: 'z1' }, 'z2');
    const reply = () => say(ME, { kind: 'reply', to: 'z1', sentAt: 2 });
    assert.deepEqual(at(snoozed, prompt, snooze(UNTIL), ask), ['waiting', undefined], 'the agent asks');
    assert.deepEqual(at(snoozed, prompt, snooze(UNTIL), say(AGENT, { kind: 'answer', to: 'z1' })), ['done', undefined], 'it answers');
    assert.deepEqual(at(snoozed, prompt, snooze(UNTIL), say(AGENT, { kind: 'failed', to: 'z1' })), ['done', undefined], 'it fails');
    assert.deepEqual(at(snoozed, prompt, answer, snooze(UNTIL), reply()), ['working', undefined], 'the owner replies');
    assert.deepEqual(at(snoozed, prompt, snooze(UNTIL), reply()), ['working', undefined], 'and queues a reply');
    assert.deepEqual(at(snoozed, prompt, answer, snooze(UNTIL), say(ME, { kind: 'publish', to: 'z1', title: 'Fix it', sentAt: 4 })), ['working', undefined], 'and opens a pull request');
    assert.deepEqual(at(snoozed, prompt, ask, snooze(UNTIL), permit(ME, { kind: 'answer', to: 'z2' }, 'z3')), ['waiting', undefined], 'and answers a question');
    assert.deepEqual(at(snoozed, prompt, snooze(UNTIL), say(AGENT, { kind: 'note', to: 'z1' }), say(AGENT, { kind: 'events', to: 'z1', events: [{ kind: 'text', title: 'Still here' }] })), ['settled', UNTIL], 'its steps leave it');
    assert.deepEqual(at(later, prompt, snooze(UNTIL), say(AGENT, { kind: 'answer', to: 'z1' })), ['settled', undefined], 'a newer turn settles after its day again');

    const request = { ...say(ME, {}, 'z4'), prompt: null, run: { kind: 'request', card: 'K-7', title: 'Sums', docId: 'd', section: 's', runtime: AGENT, repo: 'team/app', sentAt: 1, hash: 'h' } };
    const run = (senderId: number, kind: string) => ({ ...say(senderId, {}), prompt: null, run: { kind, request: request.id } });
    const reported = (...kinds: string[]) => at(snoozed, request, snooze(UNTIL, 'z4'), ...kinds.map((kind) => run(AGENT, kind)));
    for (const kind of ['progress', 'note', 'fixing', 'merged', 'ended', 'stale']) assert.deepEqual(reported(kind), ['settled', UNTIL], kind);
    assert.deepEqual([reported('done'), reported('failed'), reported('review'), reported('paused')], [['done', undefined], ['done', undefined], ['waiting', undefined], ['waiting', undefined]]);
    assert.deepEqual(at(snoozed, request, run(AGENT, 'done'), snooze(UNTIL, 'z4'), run(ME, 'fix')), ['working', undefined], 'the owner asks for a fix');
  });

  test("a snooze's three choices are in the owner's local time (R-35, D-403)", () => {
    const choices = (...now: [number, number, number, number]) => snoozeChoices(new Date(...now).getTime()).map((c: { until: number }) => c.until);
    const local = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
    assert.deepEqual(choices(2026, 11, 23, 9), [local(23, 18), local(24, 9), local(28, 9)], 'a Wednesday morning');
    assert.deepEqual(choices(2026, 11, 28, 16), [local(28, 19), local(29, 9), local(35, 9)], 'from 15:00, later today is three hours on; a Monday names the next one');
    assert.deepEqual(choices(2026, 11, 27, 23), [local(28, 2), local(28, 9), local(28, 9)], 'late on a Sunday it passes midnight');
  });

  test("only the owner's marks count, and each field keeps its newest value (R-31)", () => {
    const mark = (senderId: number, fields: object) => ({ ...say(senderId, {}), prompt: null, mark: { to: 'm1', ...fields } });
    const prompt = say(ME, { kind: 'prompt', sentAt: 1 }, 'm1');
    const answer = say(AGENT, { kind: 'answer', to: 'm1' });
    const read = (...messages: object[]) => threadsOf([prompt, answer, ...messages], ME, AGENT, {}, 100)[0];
    assert.equal(read().mark, undefined);
    assert.equal(read(mark(AGENT, { title: 'Theirs', pinned: true, until: 9 })).mark, undefined, "not the agent's");
    const marked = read(mark(ME, { title: 'Login', pinned: true }), mark(ME, { until: 500 }), mark(ME, { title: 'Sign in' }), mark(AGENT, { pinned: false }));
    assert.deepEqual(marked.mark, { title: 'Sign in', pinned: true, until: 500 });
    assert.deepEqual(read(mark(ME, { title: 'Login', until: 500 }), mark(ME, { title: '', until: 0 })).mark, { title: '', until: 0 });
    const plain = read();
    assert.deepEqual([marked.state, marked.last, marked.messages], [plain.state, plain.last, plain.messages], 'a mark is no turn');
  });

  test("the owner's name for a chat is its title on every device, and an empty one brings its first message back (R-32)", () => {
    const name = (to: string, title: string) => ({ ...say(ME, {}), prompt: null, mark: { to, title } });
    const prompt = { ...say(ME, { kind: 'prompt', sentAt: 1 }, 'n1'), text: 'Why is login slow?' };
    const title = (...messages: object[]) => threadTitle(threadsOf(messages, ME, AGENT, {}, 100)[0]);
    assert.equal(title(prompt, name('n1', 'Login')), 'Login');
    assert.equal(title(prompt, name('n1', 'Login'), name('n1', 'Slow login')), 'Slow login', 'the newest name');
    assert.equal(title(prompt, name('n1', 'Login'), name('n1', '')), 'Why is login slow?');
    const request = { ...say(ME, {}, 'n2'), prompt: null, text: 'Run K-7: Sums', run: { kind: 'request', card: 'K-7', title: 'Sums', docId: 'd', section: 's', runtime: AGENT, repo: 'team/app', sentAt: 1, hash: 'h' } };
    assert.equal(title(request, name('n2', 'Mine')), 'K-7: Sums', "a run keeps its card's title");
  });

  test('a laptop that serves every folder takes a repository it has no folder of, and offers to clone it (R-036)', () => {
    const seat = { repo: 'team/app', online: true, lastSeen: 5, protocol: 2 };
    const agent = (extra: object) => ({ id: AGENT, online: true, lastSeen: 5, protocol: 2, agentRepos: [seat], ...extra });
    assert.equal(seatFor(agent({}), 'Team/App').noFolder, undefined, 'its folder, whatever the case');
    assert.deepEqual(seatFor(agent({}), 'team/web'), { repo: 'team/web', online: true, lastSeen: 5, protocol: 2, agent: agent({}), noFolder: true });
    assert.equal(seatFor(agent({ online: false, agentRepos: [] }), 'team/web').online, false, 'asleep');
    assert.equal(seatFor(agent({ protocol: 0, agentRepos: [] }), 'team/web'), undefined, 'an older plugin clones nothing');
  });

  test('only the owner starts or replies, only the agent answers, and only signed messages count', () => {
    const prompt = say(ME, { kind: 'prompt', repo: 'team/app', sentAt: 1 }, 'p1');
    const fake = say(ME, { kind: 'answer', to: 'p1' });
    const theirs = say(AGENT, { kind: 'reply', to: 'p1', sentAt: 2 });
    const unsigned = { ...say(AGENT, { kind: 'answer', to: 'p1' }), security: 'failed' };
    const elsewhere = say(AGENT, { kind: 'answer', to: 'p0' });
    const agentPrompt = say(AGENT, { kind: 'prompt', repo: 'team/app', sentAt: 3 });
    const plain = { ...say(ME, {}), prompt: null };
    const threads = threadsOf([prompt, fake, theirs, unsigned, elsewhere, agentPrompt, plain], ME, AGENT, {}, 100);
    assert.equal(threads.length, 1);
    assert.deepEqual(threads[0].messages, [prompt]);
    assert.equal(threads[0].state, 'working');
  });

  test("a question of the agent makes its thread Asking you, until the agent says it settled, and waits 7 days (D-120)", () => {
    const sayPermit = (senderId: number, permit: object, clientId: string, createdAt = ++id) => ({ ...say(senderId, {}, clientId, createdAt), prompt: null, permit });
    const sayRun = (senderId: number, run: object, createdAt = ++id) => ({ ...say(senderId, {}, `r${id}`, createdAt), prompt: null, run });
    const request = sayRun(ME, { kind: 'request', card: 'K-7', title: 'Sums', docId: 'd', section: 's', runtime: AGENT, repo: 'team/app', sentAt: 1, hash: 'h' });
    const asked = sayPermit(AGENT, { kind: 'question', request: request.id, what: 'run', detail: 'npm test', expires: 9 }, 'q1');
    const answered = sayPermit(ME, { kind: 'answer', to: 'q1', decision: 'once', seen: 'h', sentAt: 1 }, 'a1');
    const settled = (outcome: string) => sayPermit(AGENT, { kind: 'settled', to: 'q1', outcome }, 's1');
    const thread = (...rest: object[]) => threadsOf([request, ...rest], ME, AGENT, {}, 100)[0];
    assert.deepEqual([thread(asked).state, thread(asked).ask.message.clientId, thread(asked).ask.answered, thread(asked).messages.length], ['asking', 'q1', false, 2]);
    assert.equal(thread(asked, answered).ask.answered, true);
    assert.equal(threadsOf([request, asked, answered], ME, AGENT, { [answered.clientId]: 'failed' }, 100)[0].ask.answered, false);
    for (const outcome of ['allowed', 'allowedForRun', 'denied', 'expired', 'stopped']) assert.deepEqual([thread(asked, answered, settled(outcome)).state, thread(asked, answered, settled(outcome)).ask], ['working', undefined]);
    assert.deepEqual([thread(asked, answered, settled('stale')).state, thread(asked, answered, settled('stale')).ask.answered], ['asking', false]);
    assert.deepEqual([thread(asked, sayRun(AGENT, { kind: 'failed', request: request.id })).state, thread(asked, sayRun(AGENT, { kind: 'failed', request: request.id })).ask], ['unfinished', undefined]);
    assert.equal(thread(sayPermit(ME, { kind: 'question', request: request.id, what: 'run', detail: 'x', expires: 9 }, 'q2')).state, 'working');
    assert.equal(thread(sayPermit(7, { kind: 'question', request: request.id, what: 'run', detail: 'x', expires: 9 }, 'q3')).state, 'working');
    assert.equal(thread(asked, sayPermit(AGENT, { kind: 'answer', to: 'q1', decision: 'once', seen: 'h', sentAt: 1 }, 'a2')).ask.answered, false);
    const drink = { ...asked, permit: { ...asked.permit, questions: [{ header: 'Drink', question: 'Which?', options: [] }] } };
    assert.deepEqual(thread(drink, answered).messages.slice(1), [drink, answered], "the owner's answer to a question shows in the session (D-268)");
    const prompt = say(ME, { kind: 'prompt', repo: 'team/app', sentAt: 1 }, 'p1', 1_000);
    const converse = sayPermit(AGENT, { kind: 'question', to: 'p1', what: 'edit', detail: 'Write x', expires: 9 }, 'q9', 2_000);
    const [chat] = threadsOf([prompt, converse], ME, AGENT, {}, 2_000 + THREAD_TTL_MS + 1);
    assert.deepEqual([chat.kind, chat.state], ['question', 'asking']);
    assert.equal(threadsOf([prompt, converse], ME, AGENT, {}, 2_000 + ASK_WAIT_MS + 1)[0].state, 'ended');
  });

  test('each open question keeps its buttons, the oldest first, until the last has its answer (K-470)', () => {
    const permit = (senderId: number, fields: object, clientId: string) => ({ ...say(senderId, {}, clientId), prompt: null, permit: fields });
    const prompt = say(ME, { kind: 'prompt', repo: 'team/app', sentAt: 1 }, 'p1');
    const ask = (n: number) => permit(AGENT, { kind: 'question', to: 'p1', what: 'run', detail: `rm ${n}`, expires: 9 }, `q${n}`);
    const [q1, q2, q3] = [ask(1), ask(2), ask(3)];
    const answer = (n: number) => permit(ME, { kind: 'answer', to: `q${n}`, decision: 'once', seen: 'h', sentAt: 1 }, `a${n}`);
    const settled = (n: number, outcome = 'allowed') => permit(AGENT, { kind: 'settled', to: `q${n}`, outcome }, `s${n}`);
    const at = (...rest: object[]) => {
      const [t] = threadsOf([prompt, ...rest], ME, AGENT, {}, 100);
      return [t.state, t.ask?.message.clientId, t.ask?.answered];
    };
    assert.deepEqual(at(q1, q2, q3), ['asking', 'q1', false]);
    assert.deepEqual(at(q1, q2, answer(1)), ['asking', 'q2', false], 'the next one while the agent takes the answer');
    assert.deepEqual(at(q1, q2, answer(1), settled(1), answer(2)), ['asking', 'q2', true]);
    assert.deepEqual(at(q1, q2, answer(2), settled(2)), ['asking', 'q1', false], 'an answer to the newer one leaves the older one open');
    assert.deepEqual(at(q1, q2, answer(1), settled(1, 'stale')), ['asking', 'q1', false]);
    assert.deepEqual(at(q1, q2, answer(1), settled(1), answer(2), settled(2)), ['working', undefined, undefined]);
    const failed = say(AGENT, { kind: 'failed', to: 'p1' }, 'f1');
    const again = say(ME, { kind: 'reply', to: 'p1', sentAt: 1 }, 'r1');
    assert.deepEqual(at(q1, q2, failed, again, q3), ['asking', 'q3', false], 'a question of a turn that ended does not come back');
  });

  test('a note that was not sent does not count, and its owner finds it (K-473)', () => {
    const note = (fields: object, clientId: string) => ({ ...say(ME, {}, clientId), prompt: null, ...fields });
    const prompt = say(ME, { kind: 'prompt', repo: 'team/app', sentAt: 1 }, 'p1');
    const answered = say(AGENT, { kind: 'answer', to: 'p1' }, 'a1');
    const notes = [note({ mark: { to: 'p1', pinned: true, title: 'Mine' } }, 'n1'), note({ dismissed: { to: 'p1' } }, 'n2'), note({ added: { to: 'p1', draft: 'd1', card: 'K-1' } }, 'n3')];
    const spaces = { ...say(AGENT, {}, 'w1'), prompt: null, workspaces: [{ id: 'w', folder: '/x' }] };
    const link = note({ link: { workspace: 'w', team: 5, on: true } }, 'n4');
    const use = note({ use: { team: 5, skill: 'tidy', on: true, approver: 3 } }, 'n5');
    const all = [prompt, answered, ...notes, spaces, link, use];
    const agent = { id: AGENT, agentOwner: ME };
    const chat = { id: 5, type: 'direct', members: [{ userId: ME }, { userId: AGENT }] };
    const seen = (pending: Record<string, string>) => {
      const [t] = threadsOf(all, ME, AGENT, pending, 100);
      const state = { users: { [AGENT]: agent }, me: { id: ME }, conversations: { 5: chat }, messages: { 5: all }, pending };
      return [t.mark, t.settle?.on, t.added, workspacesOf(state, [agent])[0].teams, tickedSkills(state, 5, 3), unsentNotes(state, [chat]).map((m: { clientId: string }) => m.clientId)];
    };
    const ids = ['n1', 'n2', 'n3', 'n4', 'n5'];
    const counted = [{ pinned: true, title: 'Mine' }, true, { d1: 'K-1' }, [5], ['tidy'], []];
    assert.deepEqual(seen({}), counted);
    assert.deepEqual(seen(Object.fromEntries(ids.map((id) => [id, 'sending']))), counted);
    assert.deepEqual(seen(Object.fromEntries(ids.map((id) => [id, 'failed']))), [undefined, undefined, { d1: 'K-1' }, [], [], ids], 'a card that is on the board stays added, so nobody adds it twice');
  });

  test('conversations come newest first, and one left for a day has ended', () => {
    const old = say(ME, { kind: 'prompt', repo: 'team/app', sentAt: 1 }, 'old', 1_000);
    const fresh = say(ME, { kind: 'prompt', repo: 'team/app', sentAt: 2 }, 'fresh', 5_000);
    const late = say(AGENT, { kind: 'answer', to: 'old' }, 'a', 9_000);
    assert.deepEqual(threadsOf([old, fresh, late], ME, AGENT, {}, 10_000).map((t: { root: string }) => t.root), ['old', 'fresh']);
    const [, ended] = threadsOf([old, fresh], ME, AGENT, {}, 1_000 + THREAD_TTL_MS + 1);
    assert.deepEqual([ended.root, ended.state], ['old', 'ended']);
  });

  test('a chat is an agent chat only when it is direct, with an agent of this user', () => {
    const users = { 2: { id: 2, agentOwner: 1, deleted: false }, 3: { id: 3, agentOwner: 4, deleted: false }, 5: { id: 5, agentOwner: 1, deleted: true } };
    const state = { users, me: { id: 1 } };
    const direct = (other: number) => ({ type: 'direct', members: [{ userId: 1 }, { userId: other }] });
    assert.equal(agentOf(state, direct(2))?.id, 2);
    assert.equal(agentOf(state, direct(3)), undefined, "someone else's agent");
    assert.equal(agentOf(state, direct(5)), undefined, 'a removed agent');
    assert.equal(agentOf(state, { type: 'group', members: [{ userId: 1 }, { userId: 2 }] }), undefined);
  });
});

test("a session's group in the sidebar follows its state, and a merged pull request settles it (R-105)", () => {
  const groups = {
    waiting: ['asking', 'waiting', 'planned', 'paused'],
    working: ['working'],
    done: ['answered', 'draft', 'failed', 'unsent', 'unfinished'],
    settled: ['ended', 'done', 'stale'],
  };
  for (const [group, states] of Object.entries(groups)) for (const state of states) assert.equal(threadGroup({ state }, false), group, state);
  assert.equal(threadGroup({ state: 'draft' }, true), 'settled');
  assert.equal(threadGroup({ state: 'waiting' }, true), 'waiting', 'what waits for the owner never hides');
});

describe('The search in the Coding agents sidebar (R-33)', () => {
  const chat = (root: string, title: string, at: number, ...said: Array<[number, string, object?]>) => [
    { ...say(ME, { kind: 'prompt', sentAt: 1 }, root, at), text: title },
    ...said.map(([from, text, prompt]) => ({ ...say(from, { kind: from === ME ? 'reply' : 'answer', to: root, ...prompt }, undefined, at), text })),
  ];
  const find = (query: string, ...chats: object[][]) => {
    const { threads, lines } = searchThreads(threadsOf(chats.flat(), ME, AGENT, {}, 100), query, new Map([['b', 'WEB-7']]));
    return { roots: threads.map((t: { root: string }) => t.root), lines };
  };

  test('titles and codes come first, then text, each with the newest chat first', () => {
    const old = chat('a', 'Cookies on Safari', 10);
    const text = chat('b', 'Fix the build', 40, [AGENT, 'The COOKIE expires too early.']);
    const newer = chat('c', 'Why is login slow?', 50, [AGENT, 'It reads a cookie twice.']);
    const both = chat('d', 'Set a cookie', 30, [AGENT, 'The cookie is set.']);
    const { roots, lines } = find('cookie', old, text, newer, both);
    assert.deepEqual(roots, ['d', 'a', 'c', 'b']);
    assert.deepEqual([...lines.keys()], ['c', 'b'], 'a title needs no line');
    assert.deepEqual(find('web-7 fix', old, text, newer, both), { roots: ['b'], lines: new Map() }, 'a code');
    assert.deepEqual(find('biscuit', old, text, newer, both), { roots: [], lines: new Map() });
  });

  test('a line holds the words as they were written, from the newest message with them', () => {
    const talk = chat('a', 'Why?', 10, [AGENT, 'An old lock file.'], [ME, 'Which one?'], [AGENT, `${'Look here. '.repeat(20)}Delete the Lock\n  file${' and go on'.repeat(50)}`], [AGENT, 'Done.', { card: { kind: 'K', title: 'x', body: '' } }]);
    const { message, before, match, after } = find('lock file', talk).lines.get('a');
    assert.equal(message, (talk[3] as { id: number }).id);
    assert.deepEqual([before, match], ['…here. Delete the ', 'Lock\n  file']);
    assert.ok(after.startsWith(' and go on') && after.length < 200, 'a long answer gives one short line');
    assert.equal(find('which', talk).lines.get('a').before, '', 'nothing was cut');
  });

  test('a word far down a long first message shows in a line, since the list cuts the title', () => {
    const { roots, lines } = find('walrus', chat('a', `Read this log.\n${'ok '.repeat(200)}walrus`, 10));
    assert.deepEqual([roots, lines.get('a').match], [['a'], 'walrus']);
  });

  test('a message that waits in the queue counts, and signs in the words are only signs', () => {
    const held = chat('a', 'Why?', 10, [ME, 'Also try f(x) = [a.b]']);
    assert.equal(threadsOf(held, ME, AGENT, {}, 100)[0].queued.length, 1);
    assert.equal(find('F(x) = [a.b]', held).lines.get('a').match, 'f(x) = [a.b]');
    assert.deepEqual(find('a?b', held).roots, []);
  });
});

describe('A harness row in shared/types.ts (D-152)', () => {
  test('each harness is linked, linked and needing attention, found and not linked, or not found', () => {
    const h = (rest: Partial<HarnessState>): HarnessState => ({ name: 'Codex', knobs: [], ...rest });
    assert.equal(harnessRow(h({ linked: true, path: '/bin/codex' })), 'linked');
    assert.equal(harnessRow(h({ linked: true, path: '/bin/codex', attention: 'Not signed in.' })), 'attention');
    assert.equal(harnessRow(h({ linked: true, attention: 'I cannot find Codex on this machine.' })), 'attention', 'linked, then uninstalled');
    assert.equal(harnessRow(h({ linked: false, path: '/bin/codex', attention: 'ignored' })), 'found');
    assert.equal(harnessRow(h({ linked: false })), 'missing');
  });
});

test('a message mentions the user\'s agent by @ and its name, any case, the longest name first (R-078)', () => {
  const agents = [{ id: 2, displayName: 'Claude' }, { id: 3, displayName: 'Claude Code' }];
  assert.equal(mentioned('Ask @claude code about it', agents)?.id, 3);
  assert.equal(mentioned('@Claude, when is the demo?', agents)?.id, 2);
  assert.equal(mentioned('Claude said so', agents), undefined);
  assert.equal(mentioned('@Claudette can you review?', agents), undefined, 'a longer word is someone else');
  assert.equal(mentioned('write to me@claude.ai', agents), undefined, 'an address is no mention');
});

describe('Session codes in client/src/agents.ts (R-121)', () => {
  test("a project's prefix is its initials or first three letters, then more letters or a digit, until no other project has it", () => {
    assert.equal(freePrefix('WebChat', new Set()), 'WEB');
    assert.equal(freePrefix('Mobile App Design', new Set()), 'MAD');
    assert.equal(freePrefix('Café', new Set()), 'CAF', 'accents drop');
    assert.equal(freePrefix('Webinar', new Set(['WEB'])), 'WEBI');
    assert.equal(freePrefix('日本', new Set()), 'P', 'a name with no Latin letter');
    assert.equal(freePrefix('S', new Set(['S'])), 'S2');
  });

  test('sessions count per project in the order they started, a sealed code holds, and a taken one moves to the next', () => {
    const users = { 2: { id: 2, agentOwner: ME, deleted: false } };
    const conversations = { 9: { id: 9, type: 'direct', members: [{ userId: ME }, { userId: AGENT }] } };
    const projects = { 4: { id: 4, name: 'WebChat', memberIds: [ME, AGENT] }, 6: { id: 6, name: 'Webinar', memberIds: [ME, AGENT] } };
    const ask = (clientId: string, project?: number, code?: string) => say(ME, { kind: 'prompt', sentAt: 1, ...(project && { project }), ...(code && { code }) }, clientId);
    const messages = [ask('old', 4), ask('other', 6), ask('sealed', 4, 'WEB-2'), ask('loose'), ask('twin', 4, 'WEB-2')];
    const state = (list: object[], complete = true) => ({ users, me: { id: ME }, conversations, projects, docs: {}, pending: {}, messages: { 9: list }, historyComplete: { 9: complete } });
    const { codes, next } = sessionCodes(state(messages));
    assert.deepEqual(Object.fromEntries(codes), { old: 'WEB-1', other: 'WEBI-1', sealed: 'WEB-2', loose: 'S-1', twin: 'WEB-3' });
    assert.deepEqual([next(4), next(6), next(undefined)], ['WEB-4', 'WEBI-2', 'S-2']);
    assert.equal(sessionCodes(state(messages.slice(1))).codes.get('sealed'), 'WEB-2', 'a sealed code stays when an older session goes');
    assert.equal(sessionCodes(state(messages, false)), undefined, 'not before the whole history is in');
  });

  test('a question and a card run keep a well-formed code, and drop any other', () => {
    const code = (dto: unknown) => (dto as { code?: string } | undefined)?.code;
    assert.equal(code(readPrompt({ kind: 'prompt', sentAt: 1, code: 'WEB-7' })), 'WEB-7');
    for (const bad of ['web-7', 'WEB-0', 'TOOLONGXX-1', 'WEB 7', 7]) assert.equal(code(readPrompt({ kind: 'prompt', sentAt: 1, code: bad })), undefined, String(bad));
    const run = { kind: 'request', card: 'R-1', title: 't', docId: 'd', section: 's', runtime: 2 };
    assert.equal(code(readRun({ ...run, code: 'MAD-12' })), 'MAD-12');
  });
});

describe('Queued replies in shared/e2ee.ts and shared/types/agent.ts (R-23)', () => {
  test('an answer, an answer with a card and a failed keep a valid queue and drop bad entries', () => {
    const ok64 = 'a'.repeat(64);
    const tooLong = 'b'.repeat(65);
    const card = { kind: 'K', title: 'Bug', body: 'Details' };

    assert.deepEqual(readPrompt({ kind: 'answer', to: 'p1', queue: ['q1', 'q2'] }), { kind: 'answer', to: 'p1', queue: ['q1', 'q2'] });
    assert.deepEqual(readPrompt({ kind: 'answer', to: 'p1', options: ['Yes', 'No'], queue: ['q1'] }), { kind: 'answer', to: 'p1', options: ['Yes', 'No'], queue: ['q1'] });
    assert.deepEqual(readPrompt({ kind: 'answer', to: 'p1', card, queue: ['q1', 'q2'] }), { kind: 'answer', to: 'p1', card, queue: ['q1', 'q2'] });
    assert.deepEqual(readPrompt({ kind: 'failed', to: 'p1', queue: ['q1', 'q2'] }), { kind: 'failed', to: 'p1', queue: ['q1', 'q2'] });

    assert.deepEqual(
      readPrompt({ kind: 'answer', to: 'p1', queue: [ok64, tooLong, '', 42, null, 'q2', ok64, 'q3', 'q4', 'q5', 'q6'] }),
      { kind: 'answer', to: 'p1', queue: [ok64, 'q2', 'q3', 'q4', 'q5'] },
      'drops overlong, empty, non-string, repeated and sixth ids',
    );
    assert.equal(LIMITS.queuedReplies, 5);

    for (const bad of ['q1', 7, {}, [], ['', tooLong, 9]]) {
      assert.deepEqual(readPrompt({ kind: 'answer', to: 'p1', queue: bad }), { kind: 'answer', to: 'p1' }, `answer drops ${JSON.stringify(bad)}`);
      assert.deepEqual(readPrompt({ kind: 'failed', to: 'p1', queue: bad }), { kind: 'failed', to: 'p1' }, `failed drops ${JSON.stringify(bad)}`);
    }
  });

  test('an answer and a failed without queue read as before, and AGENT_LEVEL.queues fits under MAX_AGENT_LEVEL', () => {
    const card = { kind: 'K', title: 'Bug', body: 'Details' };
    assert.deepEqual(readPrompt({ kind: 'answer', to: 'p1' }), { kind: 'answer', to: 'p1' });
    assert.deepEqual(readPrompt({ kind: 'answer', to: 'p1', card }), { kind: 'answer', to: 'p1', card });
    assert.deepEqual(readPrompt({ kind: 'failed', to: 'p1' }), { kind: 'failed', to: 'p1' });

    const allBits = Object.values(AGENT_LEVEL).reduce((sum, bit) => sum + bit, 0);
    assert.ok(allBits < MAX_AGENT_LEVEL, 'every level bit fits below MAX_AGENT_LEVEL');
    assert.equal(new Set(Object.values(AGENT_LEVEL)).size, Object.values(AGENT_LEVEL).length, 'every level has its own bit');
    assert.equal(queuesReplies(AGENT_LEVEL.queues), true);
    assert.deepEqual([listsSessions(AGENT_LEVEL.terminals), listsSessions(allBits ^ AGENT_LEVEL.terminals)], [true, false], 'an agent released before R-36 says `sessions` and answers no ask, so the page offers its list only on `terminals`');
    assert.equal(queuesReplies(allBits ^ AGENT_LEVEL.queues), false);
  });

  test('threadsOf queues replies while working, merges multi-part answers with drafts, and moves each reply after the prior answer (D-102)', () => {
    const prompt = say(ME, { kind: 'prompt', repo: 'team/app', sentAt: 1 }, 'p1', 1);
    const r1 = say(ME, { kind: 'reply', to: 'p1', sentAt: 2 }, 'r1', 2);
    const r2 = say(ME, { kind: 'reply', to: 'p1', sentAt: 3 }, 'r2', 3);

    const [whileFirst] = threadsOf([prompt, r1, r2], ME, AGENT, {}, 100);
    assert.equal(whileFirst.state, 'working');
    assert.deepEqual(whileFirst.messages.map((m: { clientId: string }) => m.clientId), ['p1']);
    assert.deepEqual(whileFirst.queued?.map((m: { clientId: string }) => m.clientId), ['r1', 'r2']);

    const part1 = { ...say(AGENT, { kind: 'answer', to: 'p1' }, 'a1a', 4), text: 'Part 1\n' };
    const part2 = { ...say(AGENT, { kind: 'answer', to: 'p1', queue: ['r1', 'r2'] }, 'a1b', 5), text: 'Part 2' };
    const draft = say(AGENT, { kind: 'answer', to: 'p1', card: { kind: 'K', title: 'Bug', body: '' }, queue: ['r1', 'r2'] }, 'd1', 6);
    const [whileSecond] = threadsOf([prompt, r1, r2, part1, part2, draft], ME, AGENT, {}, 100);
    assert.equal(whileSecond.state, 'working');
    assert.deepEqual(whileSecond.messages.map((m: { clientId: string }) => m.clientId), ['p1', 'a1a', 'd1', 'r1']);
    assert.equal(whileSecond.messages[1].text, 'Part 1\nPart 2');
    assert.deepEqual(answerDrafts(whileSecond).map((d: { draft: { title: string } }) => d.draft.title), ['Bug']);
    assert.deepEqual(whileSecond.queued?.map((m: { clientId: string }) => m.clientId), ['r2']);

    const failedSecond = say(AGENT, { kind: 'failed', to: 'p1', queue: ['r2'] }, 'f2', 7);
    const [whileThird] = threadsOf([prompt, r1, r2, part1, part2, draft, failedSecond], ME, AGENT, {}, 100);
    assert.equal(whileThird.state, 'working');
    assert.deepEqual(whileThird.messages.map((m: { clientId: string }) => m.clientId), ['p1', 'a1a', 'd1', 'r1', 'f2', 'r2']);
    assert.equal(whileThird.queued, undefined);

    const thirdAnswer = say(AGENT, { kind: 'answer', to: 'p1' }, 'a3', 8);
    const [done] = threadsOf([prompt, r1, r2, part1, part2, draft, failedSecond, thirdAnswer], ME, AGENT, {}, 100);
    assert.equal(done.state, 'answered');
    assert.deepEqual(done.messages.map((m: { clientId: string }) => m.clientId), ['p1', 'a1a', 'd1', 'r1', 'f2', 'r2', 'a3']);
    assert.equal(done.queued, undefined);
  });

  test('threadsOf keeps an open question when a queued reply arrives, stays working on an unsent queued reply, and clears the queue on Stop (D-102)', () => {
    const prompt = say(ME, { kind: 'prompt', repo: 'team/app', sentAt: 1 }, 'p1', 1);
    const ask = { ...say(AGENT, {}, 'q1', 2), prompt: null, permit: { kind: 'question', to: 'p1', what: 'run', detail: 'npm test', expires: 99 } };
    const r1 = say(ME, { kind: 'reply', to: 'p1', sentAt: 3 }, 'r1', 3);
    const [asking] = threadsOf([prompt, ask, r1], ME, AGENT, {}, 50);
    assert.equal(asking.state, 'asking');
    assert.equal(asking.ask?.message.clientId, 'q1');
    assert.deepEqual(asking.queued?.map((m: { clientId: string }) => m.clientId), ['r1']);

    const settled = { ...say(AGENT, {}, 's1', 4), prompt: null, permit: { kind: 'settled', to: 'q1', outcome: 'allowed' } };
    const a1 = say(AGENT, { kind: 'answer', to: 'p1', queue: ['r1'] }, 'a1', 5);
    const a2 = say(AGENT, { kind: 'answer', to: 'p1' }, 'a2', 6);
    const [afterAsk] = threadsOf([prompt, ask, r1, settled, a1, a2], ME, AGENT, {}, 50);
    assert.equal(afterAsk.state, 'answered');
    assert.equal(afterAsk.ask, undefined);
    assert.deepEqual(afterAsk.messages.map((m: { clientId: string }) => m.clientId), ['p1', 'q1', 'a1', 'r1', 'a2']);

    const [unsentQueued] = threadsOf([prompt, r1], ME, AGENT, { r1: 'failed' }, 50);
    assert.equal(unsentQueued.state, 'working', 'an unsent queued reply leaves the chat Working');
    assert.deepEqual(unsentQueued.queued?.map((m: { clientId: string }) => m.clientId), ['r1']);

    const r2 = say(ME, { kind: 'reply', to: 'p1', sentAt: 4 }, 'r2', 4);
    const cancel = say(ME, { kind: 'cancel', to: 'p1', sentAt: 5 }, 'c1', 5);
    const stopped = say(AGENT, { kind: 'failed', to: 'p1' }, 'f1', 6);
    const [afterStop] = threadsOf([prompt, r1, r2, cancel, stopped], ME, AGENT, {}, 50);
    assert.equal(afterStop.state, 'failed');
    assert.equal(afterStop.queued, undefined);
    assert.deepEqual(afterStop.messages.map((m: { clientId: string }) => m.clientId), ['p1', 'r1', 'r2', 'c1', 'f1']);
  });

  test('threadsOf queues a reply sent during an unprompted turn and places it after the later answer (D-102, D-248)', () => {
    const prompt = say(ME, { kind: 'prompt', repo: 'team/app', sentAt: 1 }, 'p1', 1);
    const a1 = say(AGENT, { kind: 'answer', to: 'p1' }, 'a1', 2);
    const step = say(AGENT, { kind: 'events', to: 'p1', events: [{ kind: 'task', title: 'Background done', at: 3 }] }, 'e1', 3);
    const r1 = say(ME, { kind: 'reply', to: 'p1', sentAt: 4 }, 'r1', 4);
    const later = say(AGENT, { kind: 'answer', to: 'p1', queue: ['r1'] }, 'a2', 5);
    const replyAnswer = say(AGENT, { kind: 'answer', to: 'p1' }, 'a3', 6);

    const [duringUnprompted] = threadsOf([prompt, a1, step, r1], ME, AGENT, {}, 50);
    assert.equal(duringUnprompted.state, 'working');
    assert.deepEqual(duringUnprompted.queued?.map((m: { clientId: string }) => m.clientId), ['r1']);

    const [afterLater] = threadsOf([prompt, a1, step, r1, later], ME, AGENT, {}, 50);
    assert.equal(afterLater.state, 'working');
    assert.deepEqual(afterLater.messages.map((m: { clientId: string }) => m.clientId), ['p1', 'a1', 'a2', 'r1']);
    assert.equal(afterLater.queued, undefined);

    const [finished] = threadsOf([prompt, a1, step, r1, later, replyAnswer], ME, AGENT, {}, 50);
    assert.equal(finished.state, 'answered');
    assert.deepEqual(finished.messages.map((m: { clientId: string }) => m.clientId), ['p1', 'a1', 'a2', 'r1', 'a3']);
  });
});

describe('A prompt that asks for a worktree (R-27)', () => {
  const read = (extra: object) => readPrompt({ kind: 'prompt', sentAt: 1, ...extra });

  test('a prompt keeps worktree: true with a repository or a workspace', () => {
    assert.deepEqual(read({ repo: 'team/app', worktree: true }), { kind: 'prompt', sentAt: 1, repo: 'team/app', worktree: true });
    assert.deepEqual(read({ workspace: 'abcdef0123456789', worktree: true }), { kind: 'prompt', sentAt: 1, workspace: 'abcdef0123456789', worktree: true });
  });

  test('a prompt drops it with neither, and for any value but true, and a reply never carries it', () => {
    assert.deepEqual(read({ worktree: true }), { kind: 'prompt', sentAt: 1 });
    assert.deepEqual(read({ workspace: 'no', worktree: true }), { kind: 'prompt', sentAt: 1 });
    for (const worktree of [false, 1, 'true', {}]) assert.deepEqual(read({ repo: 'team/app', worktree }), { kind: 'prompt', sentAt: 1, repo: 'team/app' }, JSON.stringify(worktree));
    assert.deepEqual(readPrompt({ kind: 'reply', to: 'p1', sentAt: 2, repo: 'team/app', worktree: true }), { kind: 'reply', to: 'p1', sentAt: 2 });
  });

  test('AGENT_LEVEL.changes is its own bit (R-25)', () => {
    assert.equal(AGENT_LEVEL.changes, 8388608);
    assert.equal(showsChanges(AGENT_LEVEL.changes), true);
    assert.equal(showsChanges(AGENT_LEVEL.worktrees), false);
  });

  test('AGENT_LEVEL.worktrees is its own bit', () => {
    assert.equal(AGENT_LEVEL.worktrees, 4194304);
    assert.equal(worksApart(AGENT_LEVEL.worktrees), true);
    assert.equal(worksApart(AGENT_LEVEL.queues), false);
  });
});

describe('A chat in its own worktree, in client/src/agents.ts (R-28)', () => {
  test('the line about work that stays reaches its thread, and leaves an ended chat ended', () => {
    const prompt = say(ME, { kind: 'prompt', repo: 'team/app', worktree: true, sentAt: 1 }, 'w1', 1);
    const answer = say(AGENT, { kind: 'answer', to: 'w1' }, 'w2', 2);
    const kept = say(AGENT, { kind: 'note', to: 'w1' }, 'w3', 2 + THREAD_TTL_MS + 1);
    const [thread] = threadsOf([prompt, answer, kept], ME, AGENT, {}, kept.createdAt + 1);
    assert.deepEqual([thread.messages.at(-1), thread.state, thread.last], [kept, 'ended', 2]);
  });
});

describe('Where a chat can be forked, in client/src/agents.ts (R-39)', () => {
  const chat = [
    { ...say(ME, { kind: 'prompt', repo: 'team/app', sentAt: 1 }, 'p1', 1), text: 'One' },
    say(AGENT, { kind: 'answer', to: 'p1' }, 'a1', 2),
    say(AGENT, { kind: 'answer', to: 'p1' }, 'a1b', 3),
    say(AGENT, { kind: 'answer', to: 'p1', card: { kind: 'K', title: 'Bug', body: 'Details' } }, 'a2', 4),
    { ...say(ME, { kind: 'reply', to: 'p1', sentAt: 5 }, 'p2', 5), text: 'Two' },
    say(AGENT, { kind: 'failed', to: 'p1' }, 'a3', 6),
    say(ME, { kind: 'reply', to: 'p1', sentAt: 7, handover: { harness: 'Codex' } }, 'p3', 7),
  ].map((m, i) => ({ ...m, id: i + 1 }));
  const points = (messages: object[] = chat, level: number = AGENT_LEVEL.forks) => {
    const [thread] = threadsOf(messages, ME, AGENT, {}, 10);
    return thread.messages.map((m: { clientId: string }, i: number) => [m.clientId, forkAt(thread, i, level)]);
  };

  test('at an answer, by its first part, and at the words of its owner, from the answer before them', () => {
    const fork = { from: 'p1', at: 'a1' };
    assert.deepEqual(points(), [['p1', { edits: 'One', fork: undefined }], ['a1', { fork }], ['a2', undefined], ['p2', { edits: 'Two', fork }], ['a3', undefined], ['p3', undefined]]);
  });

  test('and says when the message had files, which the changed one does not carry', () => {
    const files = [{ id: 'f1', key: 'k', name: 'spec.pdf', type: 'application/pdf', size: 4 }];
    const first = { ...chat[0]!, prompt: { ...(chat[0] as { prompt: object }).prompt, files } };
    assert.deepEqual(points([first, ...chat.slice(1, 4)]), [['p1', { edits: 'One', fork: undefined, files: true }], ...points().slice(1, 3)]);
  });

  test('nowhere for an agent that would start a chat that knows nothing, on a message still on its way, or in a card run', () => {
    assert.ok(points(chat, AGENT_LEVEL.queues).every((p: unknown[]) => p[1] === undefined));
    assert.deepEqual(points([{ ...chat[0]!, id: -1 }]), [['p1', undefined]]);
    const run = { ...say(ME, {}, 'r1', 1), id: 1, prompt: undefined, run: { kind: 'request', card: 'K-1', title: 'Fix' } };
    assert.deepEqual(points([run]), [['r1', undefined]]);
  });

  test('not at a reply that waits, for a turn or for a limit, and at one that a running turn took from the answer before that turn', () => {
    const reply = (clientId: string, more: object = {}) => say(ME, { kind: 'reply', to: 'p1', sentAt: 5, ...more }, clientId, 5);
    const took = say(AGENT, { kind: 'events', to: 'p1', events: [], took: 't1' }, 'e1', 6);
    const covers = say(AGENT, { kind: 'answer', to: 'p1', queue: ['q1'] }, 'a4', 7);
    const at = (...more: object[]) => points([...chat.slice(0, 3), ...more].map((m, i) => ({ ...m, id: i + 1 }))).slice(2);
    const before = { edits: '', fork: { from: 'p1', at: 'a1' } };
    assert.deepEqual(at(reply('w1', { startAt: 9_000 })), []);
    assert.deepEqual(at(reply('r1'), reply('q1'), reply('t1'), took), [['r1', before], ['t1', before]]);
    assert.deepEqual(at(reply('r1'), reply('q1'), reply('t1'), took, covers).slice(0, 3), [['r1', before], ['t1', before], ['a4', { fork: { from: 'p1', at: 'a4' } }]]);
  });

  test("not at the first message of a chat that goes on with a terminal's session, which the changed one would not", () => {
    const first = { ...chat[0]!, prompt: { ...(chat[0] as { prompt: object }).prompt, resume: 's-terminal' } };
    assert.deepEqual(points([first, ...chat.slice(1, 5)]), [['p1', undefined], ...points().slice(1, 4)]);
  });

  test('the first message of a fork goes on from where that fork did, and a message with no answer before it from nowhere', () => {
    const fork = { from: 'p0', at: 'a0' };
    const first = say(ME, { kind: 'prompt', repo: 'team/app', sentAt: 1, fork }, 'p1', 1);
    const failed = say(AGENT, { kind: 'failed', to: 'p1' }, 'a3', 2);
    const again = say(ME, { kind: 'reply', to: 'p1', sentAt: 3 }, 'p2', 3);
    assert.deepEqual(points([first, failed, again].map((m, i) => ({ ...m, id: i + 1 }))), [['p1', { edits: '', fork }], ['a3', undefined], ['p2', undefined]]);
  });
});

describe('A chat that asks to publish its branch (R-47)', () => {
  const read = (extra: object) => readPrompt({ kind: 'publish', to: 'p1', sentAt: 2, title: 'Add search', ...extra });

  test('a publish keeps to, sentAt and a title of up to 120 characters', () => {
    assert.deepEqual(read({ repo: 'team/app' }), { kind: 'publish', to: 'p1', sentAt: 2, title: 'Add search' });
    assert.equal(read({ title: 'x'.repeat(120) })?.kind, 'publish');
  });

  test('a publish without a valid to, sentAt or title is refused', () => {
    for (const bad of [{ to: undefined }, { to: '' }, { to: 'x'.repeat(65) }, { sentAt: undefined }, { sentAt: 0 }, { sentAt: '2' }, { title: undefined }, { title: '' }, { title: '  ' }, { title: 7 }, { title: 'x'.repeat(121) }]) assert.equal(read(bad), undefined, JSON.stringify(bad));
  });

  test('an answer keeps a valid pull, drops an invalid one, and reads as before without it', () => {
    const card = { kind: 'K', title: 'Bug', body: 'Details' };
    const pull = { repo: 'team/app', number: 7 };
    const answer = (extra: object) => readPrompt({ kind: 'answer', to: 'p1', ...extra });
    assert.deepEqual(answer({ pull: { ...pull, url: 'x' } }), { kind: 'answer', to: 'p1', pull });
    assert.deepEqual(answer({ card, pull, queue: ['q1'] }), { kind: 'answer', to: 'p1', card, pull, queue: ['q1'] });
    for (const bad of [{ repo: 'team', number: 7 }, { repo: 'team/..', number: 7 }, { repo: 'team/app', number: 0 }, { repo: 'team/app', number: 1.5 }, { repo: 'team/app', number: '7' }, { number: 7 }, 'team/app#7', null]) assert.deepEqual(answer({ pull: bad }), { kind: 'answer', to: 'p1' }, JSON.stringify(bad));
    assert.deepEqual(answer({}), { kind: 'answer', to: 'p1' });
  });

  test('AGENT_LEVEL.publishes is its own bit', () => {
    assert.equal(AGENT_LEVEL.publishes, 16777216);
    assert.equal(publishesBranches(AGENT_LEVEL.publishes), true);
    assert.equal(publishesBranches(AGENT_LEVEL.changes), false);
    assert.ok(AGENT_LEVEL.publishes < MAX_AGENT_LEVEL);
  });
});

describe('A chat whose branch is published, in client/src/agents.ts (R-48)', () => {
  test("a press shows Working, and its answer's pull request stays the chat's through later answers", () => {
    const pull = { repo: 'team/app', number: 7 };
    const said = [say(ME, { kind: 'prompt', repo: 'team/app', worktree: true, sentAt: 1 }, 'w1', 1), say(AGENT, { kind: 'answer', to: 'w1' }, 'w2', 2), say(ME, { kind: 'publish', to: 'w1', title: 'Fix it', sentAt: 3 }, 'w3', 3)];
    const read = (...more: typeof said) => threadsOf([...said, ...more], ME, AGENT, {}, 9)[0]!;
    assert.deepEqual([read().state, read().messages.length, threadPull(read())], ['working', 3, undefined]);
    assert.equal(threadsOf(said, ME, AGENT, { w3: 'failed' }, 9)[0]!.state, 'unsent');
    const forged = say(AGENT, { kind: 'publish', to: 'w1', title: 'Fix it', sentAt: 3 }, 'w4', 4);
    assert.equal(threadsOf([...said.slice(0, 2), forged], ME, AGENT, {}, 9)[0]!.state, 'answered', 'only the owner presses it');
    const opened = say(AGENT, { kind: 'answer', to: 'w1', pull }, 'w5', 5);
    const later = read(opened, say(AGENT, { kind: 'answer', to: 'w1' }, 'w6', 6));
    assert.deepEqual([later.state, later.messages.length, threadPull(later)], ['answered', 5, pull], 'an answer of its own does not take the link away');
  });
});

describe('A prompt that names a fork point (R-38)', () => {
  const read = (extra: object) => readPrompt({ kind: 'prompt', sentAt: 1, ...extra });
  const id = 'a'.repeat(64);

  test('a prompt keeps a fork with two ids of up to 64 characters, and nothing else in it', () => {
    assert.deepEqual(read({ fork: { from: id, at: 'm7', more: 1 } }), { kind: 'prompt', sentAt: 1, fork: { from: id, at: 'm7' } });
  });

  test('a prompt drops the whole fork when an id is bad, and a reply never carries it', () => {
    const long = 'a'.repeat(65);
    for (const fork of [null, 'p1', {}, { from: 'p1' }, { at: 'm7' }, { from: '', at: 'm7' }, { from: 'p1', at: '' }, { from: long, at: 'm7' }, { from: 'p1', at: long }, { from: 7, at: 'm7' }]) assert.deepEqual(read({ fork }), { kind: 'prompt', sentAt: 1 }, JSON.stringify(fork));
    assert.deepEqual(readPrompt({ kind: 'reply', to: 'p1', sentAt: 2, fork: { from: 'p1', at: 'm7' } }), { kind: 'reply', to: 'p1', sentAt: 2 });
  });

  test('AGENT_LEVEL.forks is its own bit', () => {
    assert.equal(AGENT_LEVEL.forks, 524288);
    assert.equal(forksChats(AGENT_LEVEL.forks), true);
    assert.equal(forksChats(AGENT_LEVEL.queues), false);
    assert.ok(AGENT_LEVEL.forks < MAX_AGENT_LEVEL);
  });
});

describe('A chat that a schedule starts (R-45)', () => {
  const schedule = (senderId: number, content: object) => ({ ...say(senderId, {}), prompt: null, schedule: { id: 's1', sentAt: 1, ...content } });
  const set = () => schedule(ME, { at: '09:00', days: [1], text: 'Check.', repo: 'team/app', project: 4, harness: 'claude' });
  const due = (senderId = AGENT) => say(senderId, { kind: 'due', schedule: 's1', at: 5 }, 'due1');
  const threads = (...messages: object[]) => threadsOf(messages, ME, AGENT, {}, 100);

  test('a prompt keeps a well-formed due', () => {
    assert.deepEqual(readPrompt({ kind: 'due', schedule: 's1', at: 5, to: 'p1' }), { kind: 'due', schedule: 's1', at: 5 });
    for (const bad of [{ schedule: '' }, { schedule: 'x'.repeat(65) }, { schedule: undefined }, { at: 0 }, { at: '5' }]) assert.equal(readPrompt({ kind: 'due', schedule: 's1', at: 5, ...bad }), undefined, JSON.stringify(bad));
  });

  test("a due from the owner's agent starts a chat that its answer follows", () => {
    const [thread] = threads(set(), due());
    assert.deepEqual([thread.root, thread.kind, thread.state, thread.repo, thread.project, thread.harness], ['due1', 'question', 'working', 'team/app', 4, 'claude']);
    assert.equal(canSendNow(thread, { prompt: { kind: 'reply', to: 'due1', sentAt: 1 } }, AGENT_LEVEL.steers, [{ name: 'claude', knobs: ['steers'] }]), true);
    const [answered] = threads(set(), due(), say(AGENT, { kind: 'answer', to: 'due1' }));
    assert.equal(answered.state, 'answered');
  });

  test('its chat runs what the agent held, not a change that got lost (R-46)', () => {
    const lost = schedule(ME, { sentAt: 2, at: '09:00', days: [1], text: 'Check.', repo: 'team/other', mode: 'plan' });
    const list = (sentAt: number, senderId = AGENT) => ({ ...say(senderId, {}), prompt: null, scheduleState: [{ id: 's1', sentAt }] });
    const task = (...messages: object[]) => threads(...messages, due())[0].task;
    assert.equal(task(set(), lost, list(1)).repo, 'team/app');
    assert.equal(task(set(), lost, list(1), list(2)).repo, 'team/other');
    assert.equal(task(set(), lost, list(1, ME)).repo, 'team/other', 'and only its own agent says what it holds');
  });

  test('a removed schedule keeps the chats it started', () => {
    assert.equal(threads(set(), due(), schedule(ME, { remove: true })).length, 1);
  });

  test('a due shows nothing with an unknown schedule, one the owner did not send, or another sender', () => {
    assert.deepEqual(threads(due()), []);
    assert.deepEqual(threads(schedule(ME, { remove: true }), due()), []);
    assert.deepEqual(threads(schedule(AGENT, { repo: 'team/app' }), due()), []);
    assert.deepEqual(threads(set(), due(3)), []);
    assert.deepEqual(threads(set(), due(ME)), []);
  });

  test('AGENT_LEVEL.schedules is its own bit', () => {
    assert.equal(AGENT_LEVEL.schedules, 1048576);
    assert.equal(takesSchedules(AGENT_LEVEL.schedules), true);
    assert.equal(takesSchedules(AGENT_LEVEL.changes), false);
  });
});

describe('A reply that names its start time (R-43)', () => {
  const read = (extra: object) => readPrompt({ kind: 'reply', to: 'p1', sentAt: 2, ...extra });

  test('a reply keeps a startAt, in the past or far ahead', () => {
    for (const startAt of [1, 4102444800000]) assert.deepEqual(read({ startAt }), { kind: 'reply', to: 'p1', sentAt: 2, startAt });
  });

  test('a reply drops a startAt that is not a whole number above zero, and a prompt never carries it', () => {
    for (const startAt of [0, -1, 1.5, NaN, Infinity, '5', null, true]) assert.deepEqual(read({ startAt }), { kind: 'reply', to: 'p1', sentAt: 2 }, String(startAt));
    assert.deepEqual(readPrompt({ kind: 'prompt', sentAt: 1, startAt: 5 }), { kind: 'prompt', sentAt: 1 });
  });

  test('AGENT_LEVEL.resumes is its own bit', () => {
    assert.equal(AGENT_LEVEL.resumes, 2097152);
    assert.equal(resumesLater(AGENT_LEVEL.resumes), true);
    assert.equal(resumesLater(AGENT_LEVEL.schedules), false);
    assert.ok(AGENT_LEVEL.resumes < MAX_AGENT_LEVEL);
  });
});

describe('A reply that joins the running turn (R-49)', () => {
  const read = (extra: object) => readPrompt({ kind: 'steer', to: 'p1', message: 'r1', sentAt: 2, ...extra });
  const events = (extra: object) => readPrompt({ kind: 'events', to: 'p1', events: [], ...extra });
  const id = 'a'.repeat(64);

  test('a steer keeps to, message and sentAt, and no text', () => {
    assert.deepEqual(read({ message: id, text: 'again' }), { kind: 'steer', to: 'p1', message: id, sentAt: 2 });
  });

  test('a steer without both ids and a time is refused', () => {
    for (const bad of [{ to: undefined }, { to: '' }, { to: 'x'.repeat(65) }, { message: undefined }, { message: '' }, { message: 'x'.repeat(65) }, { message: 7 }, { sentAt: undefined }, { sentAt: 0 }, { sentAt: '2' }]) assert.equal(read(bad), undefined, JSON.stringify(bad));
  });

  test('events keep a took of up to 64 characters, drop any other, and read as before without it', () => {
    assert.deepEqual(events({ took: id }), { kind: 'events', to: 'p1', events: [], took: id });
    for (const took of [undefined, '', 'a'.repeat(65), 7, null]) assert.deepEqual(events({ took }), { kind: 'events', to: 'p1', events: [] }, String(took));
  });

  test('AGENT_LEVEL.steers is its own bit', () => {
    assert.equal(AGENT_LEVEL.steers, 262144);
    assert.equal(steersTurns(AGENT_LEVEL.steers), true);
    assert.equal(steersTurns(AGENT_LEVEL.queues), false);
    assert.ok(AGENT_LEVEL.steers < MAX_AGENT_LEVEL);
  });
});

describe('A queued message that its owner sends into the running turn (R-50)', () => {
  const step = (title: string) => ({ kind: 'command', title, at: 1 });
  const events = (events: object[], took?: string) => say(AGENT, { kind: 'events', to: 'p1', events, ...(took && { took }) });
  const steer = (message: string) => say(ME, { kind: 'steer', to: 'p1', message, sentAt: 1 });
  const reply = (clientId: string, extra: object = {}) => say(ME, { kind: 'reply', to: 'p1', sentAt: 1, ...extra }, clientId);
  const ids = (list?: { clientId: string }[]) => list?.map((m) => m.clientId);
  const read = (messages: object[], pending = {}) => threadsOf(messages, ME, AGENT, pending, 100)[0];

  test('takes its place among the steps at the moment the turn took it, and the rest of the queue waits on', () => {
    const [prompt, before, r1, r2] = [say(ME, { kind: 'prompt', sentAt: 1 }, 'p1'), events([step('one')]), reply('r1'), reply('r2')];
    const [more, order, took, after] = [events([step('two')]), steer('r2'), events([], 'r2'), events([step('three')])];
    const thread = read([prompt, before, r1, r2, more, order, took, after]);
    assert.equal(thread.state, 'working');
    assert.deepEqual([ids(thread.messages), ids(thread.queued)], [['p1', 'r2'], ['r1']]);
    assert.deepEqual([thread.messages[1].id, thread.messages[1].createdAt], [took.id, took.createdAt], 'between the steps before it and those after it');
    const answer = say(AGENT, { kind: 'answer', to: 'p1', queue: ['r1'] }, 'a1');
    const next = read([prompt, before, r1, r2, more, order, took, after, answer]);
    assert.deepEqual([ids(next.messages), next.queued], [['p1', 'r2', 'a1', 'r1'], undefined], 'the turn that took it answers it, and the other is next');
  });

  test('a turn takes a message before its own first step', () => {
    const [prompt, r1, r2] = [say(ME, { kind: 'prompt', sentAt: 1 }, 'p1'), reply('r1'), reply('r2')];
    const thread = read([prompt, r1, r2, say(AGENT, { kind: 'answer', to: 'p1', queue: ['r1', 'r2'] }, 'a1'), steer('r2'), events([], 'r2')]);
    assert.deepEqual([ids(thread.messages), thread.queued], [['p1', 'a1', 'r1', 'r2'], undefined]);
  });

  test('is on its way from the press until the next word of the agent, so one that no turn took can be sent again', () => {
    const [prompt, r1, order] = [say(ME, { kind: 'prompt', sentAt: 1 }, 'p1'), reply('r1'), steer('r1')];
    assert.deepEqual(read([prompt, r1]).steered, undefined);
    assert.deepEqual(read([prompt, r1, order]).steered, ['r1']);
    assert.deepEqual(read([prompt, r1, order], { [order.clientId]: 'failed' }).steered, undefined, 'the order did not leave the page');
    const missed = read([prompt, r1, order, events([step('one')])]);
    assert.deepEqual([missed.steered, ids(missed.queued)], [undefined, ['r1']]);
    const refused = read([prompt, r1, order, events([])]);
    assert.deepEqual([refused.steered, ids(refused.queued), refused.state], [undefined, ['r1'], 'working'], 'a refusal is a word with no step');
    assert.deepEqual(read([prompt, r1, order, say(AGENT, { kind: 'failed', to: 'p1', queue: ['r1'] })]).steered, undefined);
  });

  test('a took from anyone but the agent, or of a message that does not wait, changes nothing', () => {
    const [prompt, r1] = [say(ME, { kind: 'prompt', sentAt: 1 }, 'p1'), reply('r1')];
    const forged = say(ME, { kind: 'events', to: 'p1', events: [], took: 'r1' });
    for (const message of [forged, events([], 'r9')]) assert.deepEqual([ids(read([prompt, r1, message]).messages), ids(read([prompt, r1, message]).queued)], [['p1'], ['r1']]);
  });

  test('shows its button only for plain words, in a chat whose own harness steers, on an agent that does', () => {
    const harnesses = [{ name: 'Claude Code', knobs: ['own'] }, { name: 'Codex', knobs: ['own', 'steers'] }];
    const [codex, claude, unnamed] = ['Codex', 'Claude Code', undefined].map((harness) => read([say(ME, { kind: 'prompt', sentAt: 1, harness }, 'p1')]));
    const level = AGENT_LEVEL.steers | AGENT_LEVEL.queues;
    const shows = (thread: object, message: object = reply('r1'), protocol = level) => canSendNow(thread, message, protocol, harnesses);
    assert.equal(shows(codex), true);
    assert.equal(shows(claude), false, 'also when another linked harness can');
    assert.equal(shows(unnamed), false);
    assert.equal(shows(codex, reply('r1'), AGENT_LEVEL.queues), false, 'an older agent ignores the order');
    assert.equal(canSendNow(codex, reply('r1'), level, undefined), false, 'before the agent said what it has');
    assert.equal(shows({ ...codex, state: 'asking' }), false);
    assert.equal(shows(codex, reply('r1', { files: [{ id: 'f' }] })), false);
    assert.equal(shows(codex, reply('r1', { card: { kind: 'K', title: '', body: '' } })), false);
    for (const own of [{ mode: 'plan' }, { model: 'gpt-5.5-mini' }, { effort: 'high' }]) assert.equal(shows(codex, reply('r1', own)), false, 'the running turn keeps the ones it began with');
  });
});

describe('A chat that waits for the reset of its limit (R-44)', () => {
  const [NOW, HOUR, DAY] = [1_800_000_000_000, 60 * 60_000, 24 * 60 * 60_000];
  const RESET = NOW + 3 * DAY;
  const at = (ms: number) => ms / 1000;
  const mine = (prompt: object, clientId: string, ms: number) => say(ME, { to: 'p1', sentAt: ms, ...prompt }, clientId, ms);
  const theirs = (prompt: object, ms: number) => say(AGENT, { to: 'p1', ...prompt }, undefined, ms);
  const about = (limits: object, ends: object, more: object = {}) => theirs({ kind: 'events', events: [], about: { limits, ends, ...more } }, NOW - 2);
  const failed = [say(ME, { kind: 'prompt', sentAt: NOW - 3 }, 'p1', NOW - 3), about({ session: 40, week: 100 }, { session: at(NOW + HOUR), week: at(RESET) }), theirs({ kind: 'failed' }, NOW - 1)];
  const wait = mine({ kind: 'reply', startAt: RESET }, 'w1', NOW);
  const read = (messages: object[], now = NOW + 1, pending = {}) => threadsOf(messages, ME, AGENT, pending, now)[0];
  const ids = (list: { clientId: string }[] = []) => list.map((m) => m.clientId);

  test('offers the time when every limit that is used up has reset, and only after a turn that failed', () => {
    const offer = (limits: object, ends: object, more: object = {}, state = 'failed', now = NOW) => limitResets({ state, about: { limits, ends, ...more } }, now);
    assert.equal(limitResets(read(failed), NOW), RESET);
    assert.equal(offer({ session: 100, week: 100 }, { session: at(NOW + HOUR), week: at(RESET) }), RESET, 'the later of the two');
    assert.equal(offer({ session: 100, week: 60 }, { session: at(NOW + HOUR), week: at(RESET) }), NOW + HOUR);
    assert.equal(offer({ session: 100, week: 100 }, { session: at(NOW + HOUR) }), undefined, 'one of them does not say when');
    assert.equal(offer({ session: 99, week: 99 }, { session: at(NOW + HOUR), week: at(RESET) }), undefined, 'it failed for another reason');
    assert.equal(offer({ session: 100 }, { session: at(NOW) }), undefined, 'the reset has passed');
    assert.equal(offer({ week: 100 }, { week: at(NOW + 8 * DAY) }), NOW + 8 * DAY);
    assert.equal(offer({ week: 100 }, { week: at(NOW + 8 * DAY + 1000) }), undefined, 'longer than the agent keeps it');
    assert.equal(offer({ fable: 100 }, { fable: at(RESET) }, { model: 'claude-opus-5-5' }), undefined, 'the limit of another model');
    assert.equal(offer({ fable: 100 }, { fable: at(RESET) }, { model: 'claude-fable-5-2' }), RESET);
    for (const state of ['answered', 'working', 'later', 'ended', 'unsent']) assert.equal(offer({ week: 100 }, { week: at(RESET) }, {}, state), undefined, state);
    assert.equal(limitResets({ state: 'failed' }, NOW), undefined, 'a coding agent that says nothing of its limits');
  });

  test('waits with its message below the chat, does not end after a day, and goes on when the agent says it started', () => {
    for (const now of [NOW + 1, RESET - 1, RESET + 2 * DAY]) {
      const thread = read([...failed, wait], now);
      assert.deepEqual([thread.state, startsAt(thread, NOW), ids(thread.queued)], ['later', RESET, ['w1']]);
      assert.equal(threadGroup(thread, false, now), 'working', 'it needs nothing of its owner');
      assert.equal(canSendNow({ ...thread, harness: 'Codex', state: 'working' }, wait, AGENT_LEVEL.steers, [{ name: 'Codex', knobs: ['steers'] }]), false);
    }
    const took = theirs({ kind: 'events', events: [], took: 'w1' }, RESET + 1);
    const started = read([...failed, wait, took], RESET + HOUR);
    assert.deepEqual([started.state, started.queued, started.last], ['working', undefined, RESET + 1]);
    assert.deepEqual([started.messages.at(-1).clientId, started.messages.at(-1).createdAt], ['w1', RESET + 1], 'the time it works counts from there');
    const again = read([...failed, wait, took, theirs({ kind: 'failed' }, RESET + 2)], RESET + 3);
    assert.deepEqual([again.state, limitResets(again, RESET + 3)], ['failed', undefined]);
    const next = theirs({ kind: 'events', events: [], about: { limits: { week: 100 }, ends: { week: at(RESET + DAY) } } }, RESET + 2);
    assert.equal(limitResets(read([...failed, wait, took, next, theirs({ kind: 'failed' }, RESET + 3)], RESET + 4), RESET + 4), RESET + DAY, 'the next time');
  });

  test('Stop, a refusal and a new message end the wait, and one that was not sent can be sent again', () => {
    const stop = mine({ kind: 'cancel' }, 's1', NOW + 1);
    assert.deepEqual([read([...failed, wait, stop]).state, ids(read([...failed, wait, stop]).queued)], ['later', ['w1']], 'until the agent says it stopped');
    const stopped = read([...failed, wait, stop, theirs({ kind: 'failed' }, NOW + 2)]);
    assert.deepEqual([stopped.state, stopped.queued, ids(stopped.messages).slice(-3, -1)], ['failed', undefined, ['w1', 's1']]);
    const replaced = read([...failed, wait, mine({ kind: 'reply' }, 'r1', NOW + 1)]);
    assert.deepEqual([replaced.state, replaced.queued, ids(replaced.messages).slice(-2)], ['working', undefined, ['w1', 'r1']]);
    const moved = read([...failed, wait, mine({ kind: 'reply', startAt: RESET + HOUR }, 'w2', NOW + 1)]);
    assert.deepEqual([moved.state, startsAt(moved, NOW), ids(moved.queued)], ['later', RESET + HOUR, ['w2']]);
    const unsent = read([...failed, wait], NOW + 1, { w1: 'failed' });
    assert.deepEqual([unsent.state, unsent.queued, ids(unsent.messages).at(-1)], ['unsent', undefined, 'w1']);
  });

  test('promises a start only once the agent has fetched the message', () => {
    const line = (fetched: number, online: boolean, now = NOW + 1, message: object = { ...wait, id: 50 }) =>
      laterLine(read([...failed, message], now), { members: [{ userId: ME, lastDeliveredId: 50, lastReadId: 50 }, { userId: AGENT, lastDeliveredId: fetched, lastReadId: 0 }] }, online, now);
    for (const online of [true, false]) {
      assert.match(line(49, online), /more than 10 minutes, your agent will ask you to send it again/);
      assert.doesNotMatch(line(49, online), /until|starts/i);
      assert.match(line(50, online), /^Waits until .* this starts once it wakes\.$/);
    }
    assert.match(line(49, false, RESET + 1), /isn’t answering.*10 minutes/, 'its time does not change that');
    assert.match(line(50, true, NOW + 1, { ...wait, id: -1 }), /10 minutes/, 'the server does not have it yet');
    assert.deepEqual([line(50, true, RESET), line(50, false, RESET)], ['Starting…', 'Your machine isn’t answering, so this starts once it does.']);
  });

  test('a page that has not loaded the steps of the chat shows no time that has passed, and the message above its answer', () => {
    assert.equal(startsAt(read([...failed, wait], RESET), RESET), undefined);
    const note = theirs({ kind: 'failed', queue: ['w1'] }, NOW + 5);
    const [answer, more] = [theirs({ kind: 'answer' }, RESET + 2), theirs({ kind: 'answer' }, RESET + 3)];
    const kinds = (thread: { messages: { clientId?: string; prompt: { kind: string } }[] }) => thread.messages.slice(2).map((m) => m.prompt.kind);
    const answered = read([...failed, wait, note, answer, more], RESET + 4);
    assert.deepEqual([answered.state, answered.queued, kinds(answered)], ['answered', undefined, ['failed', 'reply', 'answer']]);
    const wentOn = read([...failed, wait, answer, mine({ kind: 'reply' }, 'r1', RESET + 5)], RESET + 6);
    assert.deepEqual([wentOn.state, kinds(wentOn)], ['working', ['reply', 'answer', 'reply']]);
    const own = read([...failed, wait, theirs({ kind: 'answer' }, NOW + 5), theirs({ kind: 'answer', queue: ['w1'] }, NOW + 6)]);
    assert.deepEqual([own.state, ids(own.queued)], ['later', ['w1']], 'only the last part of a long answer names it');
  });

  test('goes on waiting through what the agent says meanwhile, as long as it names the message', () => {
    const says = (kind: string, queue?: string[]) => theirs({ kind, ...(queue && { queue }) }, NOW + 5);
    for (const kind of ['answer', 'failed']) assert.deepEqual([read([...failed, wait, says(kind, ['w1'])]).state, ids(read([...failed, wait, says(kind, ['w1'])]).queued)], ['later', ['w1']]);
    const publish = mine({ kind: 'publish', title: 'Sums' }, 'u1', NOW + 2);
    const publishing = read([...failed, wait, publish]);
    assert.deepEqual([publishing.state, ids(publishing.queued)], ['working', ['w1']]);
    assert.equal(read([...failed, wait, publish, says('failed', ['w1'])]).state, 'later');
    const both = read([...failed, wait, publish, mine({ kind: 'reply' }, 'r1', NOW + 3), says('answer', ['r1'])]);
    assert.deepEqual([both.state, ids(both.queued), both.messages.at(-1).clientId], ['working', [], 'r1'], 'a queued message goes first');
  });
});

describe('Whether a chat takes a reply, in client/src/agents.ts (R-30)', () => {
  const awake = { protocol: AGENT_LEVEL.answers | AGENT_LEVEL.queues, online: true, lastSeen: 1 };
  const block = (state: string, { kind = 'question', agent = awake, pending = {}, ...more }: Record<string, any> = {}) => replyBlock({ kind, state, messages: [{ text: 'Go' }], ...more }, agent, pending);

  test('a chat that waits for its owner takes one, and a working one queues it while there is room', () => {
    for (const state of ['answered', 'failed', 'unsent', 'waiting', 'later', 'working']) assert.equal(block(state), '', state);
    for (const state of ['draft', 'waiting', 'paused', 'planned']) assert.equal(block(state, { kind: 'card' }), '', state);
    assert.match(block('working', { queued: Array(5).fill({}) }), /queue is full/);
  });

  test('any other says why not', () => {
    assert.match(block('working', { kind: 'card' }), /still works/, 'a run that works takes a reply only after its turn, or never');
    assert.match(block('working', { agent: { ...awake, protocol: AGENT_LEVEL.answers } }), /still works/);
    assert.match(block('asking'), /asks you something/);
    assert.match(block('ended'), /ended after a day/);
    for (const state of ['done', 'stale']) assert.match(block(state, { kind: 'card' }), /has finished/, state);
    assert.match(block('unfinished', { kind: 'card' }), /Start it again/);
    assert.match(block('unsent', { kind: 'card' }), /was not sent/);
    assert.match(block('answered', { agent: { ...awake, online: false } }), /asleep/);
    assert.match(block('answered', { agent: { ...awake, protocol: 0 } }), /too old/);
    const messages = [{ text: 'Go' }, { clientId: 'c1', prompt: { kind: 'cancel' } }];
    assert.match(block('working', { messages }), /is stopping/, 'Stop drops what is queued');
    assert.match(block('later', { messages }), /is stopping/);
    assert.equal(block('working', { messages, pending: { c1: 'failed' } }), '');
  });
});
