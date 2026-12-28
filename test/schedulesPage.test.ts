import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ScheduleDTO, ScheduledTaskDTO } from '../shared/types.ts';
import './fakeBrowser.ts';

const clientSchedules = '../client/src/schedules.ts';
const { daysWords, foldSchedules } = await import(clientSchedules);

const [ME, AGENT, MINUTE] = [1, 2, 60_000];
const now = 100 * 24 * 60 * MINUTE;
const deps = { id: 'deps', at: '09:00', days: [1], text: 'Check the dependencies.', repo: 'team/app' };

let id = 0;
const order = (change: object = {}, { ago = 0, ...rest }: { ago?: number; senderId?: number; security?: string } = {}) => ({ id: ++id, clientId: `c${id}`, senderId: ME, security: 'encrypted', text: '', schedule: { ...deps, sentAt: now - ago, ...change } as ScheduleDTO, ...rest });
const state = (scheduleState: ScheduledTaskDTO[], rest: object = {}) => ({ id: ++id, clientId: `c${id}`, senderId: AGENT, security: 'encrypted', text: '', scheduleState, ...rest });
const removal = (ago = 0) => ({ ...order(), schedule: { id: 'deps', sentAt: now - ago, remove: true } });
type Row = { task: { text: string; paused?: true }; state?: string; next?: number; skipped?: number };
const fold = (messages: object[], pending = {}): Row[] => foldSchedules(messages, ME, AGENT, pending, now);
const shown = (messages: object[], pending = {}) => fold(messages, pending).map((r) => [r.task.text, r.task.paused, r.state, r.next]);
const saved = (ago: number, next = 5) => [order({}, { ago }), state([{ id: 'deps', sentAt: now - ago, next }])];

test('a task is waiting until the agent holds it, and not saved when it did not take it within 10 minutes (R-46)', () => {
  assert.deepEqual(shown([order({}, { ago: 9 * MINUTE })]), [[deps.text, undefined, 'saving', undefined]]);
  assert.deepEqual(shown([order({}, { ago: 11 * MINUTE })]), [[deps.text, undefined, 'lost', undefined]]);
  const failed = order();
  assert.deepEqual(shown([failed], { [failed.clientId]: 'failed' }), [[deps.text, undefined, 'lost', undefined]]);
  assert.deepEqual(shown(saved(60 * MINUTE)), [[deps.text, undefined, undefined, 5]]);
});

test('a change shows as waiting, and one that got lost leaves the task the agent runs, and says so', () => {
  const kept = saved(60 * MINUTE);
  assert.deepEqual(shown([...kept, order({ paused: true }, { ago: MINUTE })]), [[deps.text, true, 'saving', undefined]]);
  assert.deepEqual(shown([...kept, order({ paused: true }, { ago: 11 * MINUTE })]), [[deps.text, undefined, 'stale', 5]], 'a pause that did not arrive is no pause');
  assert.deepEqual(shown([...kept, order({ text: 'Newer.' }, { ago: 30 * MINUTE }), state([{ id: 'deps', sentAt: now - 30 * MINUTE, next: 6 }])]), [['Newer.', undefined, undefined, 6]]);
  assert.deepEqual(shown([...kept, order({ text: 'Older.' }, { ago: 90 * MINUTE })]), [[deps.text, undefined, undefined, 5]], 'the newest is the one signed last, in whatever order they come');
});

test('a pause and a removal wait for an agent that has been away since before them, however long (K-464)', () => {
  const sent = (message: object, ago: number) => ({ ...message, createdAt: now - ago * MINUTE });
  const away = (messages: object[], since: number) => (foldSchedules(messages, ME, AGENT, {}, now, now - since * MINUTE) as Row[]).map((r) => [r.task.paused, r.state, r.next]);
  const kept = saved(60 * MINUTE);
  const [pause, remove, edit] = [sent(order({ paused: true }, { ago: 30 * MINUTE }), 30), sent(removal(30 * MINUTE), 30), sent(order({ text: 'Newer.' }, { ago: 30 * MINUTE }), 30)];
  assert.deepEqual([away([...kept, pause], 31), away([...kept, remove], 31)], [[[true, 'saving', undefined]], [[undefined, 'removing', 5]]]);
  assert.deepEqual([away([...kept, pause], 29), away([...kept, remove], 29)], [[[undefined, 'stale', 5]], [[undefined, 'stale', 5]]], 'an agent that was there since did not take them');
  assert.deepEqual(away([...kept, edit], 31), [[undefined, 'stale', 5]], 'a change that starts something does not wait');
});

test('a removed task is gone once the agent dropped it, and stays when the removal got lost', () => {
  const kept = saved(60 * MINUTE);
  assert.deepEqual(shown([...kept, removal(MINUTE)]), [[deps.text, undefined, 'removing', 5]]);
  assert.deepEqual(shown([...kept, removal(11 * MINUTE)]), [[deps.text, undefined, 'stale', 5]]);
  assert.deepEqual(shown([...kept, removal(11 * MINUTE), state([])]), []);
  assert.deepEqual(shown([order({}, { ago: 20 * MINUTE }), removal()]), [], 'and at once when the agent never had it');
});

test('only what the owner sent and what their own agent says counts, and only encrypted', () => {
  assert.deepEqual(shown([order({}, { senderId: AGENT }), order({}, { senderId: 3 }), order({}, { security: 'plain' })]), []);
  const [mine, theirs] = saved(60 * MINUTE);
  for (const change of [{ senderId: ME }, { senderId: 3 }, { security: 'plain' }]) assert.equal(fold([mine!, { ...theirs, ...change }])[0]!.state, 'lost');
  assert.deepEqual(shown([state([{ id: 'other', sentAt: 1, next: 5 }])]), [], 'nor a task the owner did not send');
});

test('the list keeps the order the tasks were made in, and says which time the agent skipped', () => {
  const [mine] = saved(60 * MINUTE);
  const rows = fold([mine!, order({ id: 'news', text: 'News.' }, { ago: 50 * MINUTE }), state([{ id: 'news', sentAt: now - 50 * MINUTE }, { id: 'deps', sentAt: now - 60 * MINUTE, next: 5, skipped: 4 }])]);
  assert.deepEqual(rows.map((r) => [r.task.text, r.skipped]), [[deps.text, 4], ['News.', undefined]]);
});

test('the days of a task read as words, from Monday', () => {
  assert.deepEqual([[0, 1, 2, 3, 4, 5, 6], [5, 1, 2, 3, 4], [0, 1], [0, 6], [3]].map(daysWords), ['Every day', 'Weekdays', 'Mon, Sun', 'Sat, Sun', 'Wed']);
});
