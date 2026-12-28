import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, afterEach, before, beforeEach, describe, mock, test } from 'node:test';
import { nextAt } from '../agent/bots.ts';
import { AgentClient, type OpenedMessage } from '../agent/client.ts';
import { Plugin } from '../agent/plugin.ts';
import { Schedules } from '../agent/schedules.ts';
import { LIMITS, type MessageKind, type ScheduleDTO, type ScheduledTaskDTO } from '../shared/types.ts';
import type { MessageContent } from '../shared/e2ee.ts';

type Task = Extract<ScheduleDTO, { at: string }>;

const { fromOwner } = Plugin.prototype as unknown as { fromOwner(this: object, message: OpenedMessage, sentAt: number, evenLate: boolean): boolean };
const [AIDE, CHAT] = [2, 7];
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const at = (text: string) => new Date(text).getTime();

describe('a daily time on chosen days', () => {
  test('the next one is the first chosen day whose time has not come', () => {
    assert.equal(nextAt('09:00', at('2026-12-28T08:59:59'), [1]), at('2026-12-28T09:00'));
    assert.equal(nextAt('09:00', at('2026-12-28T09:00'), [1]), at('2027-01-04T09:00'), 'the minute it runs is not the next');
    assert.equal(nextAt('09:00', at('2026-12-28T10:00'), [3, 5]), at('2026-12-30T09:00'));
    assert.equal(nextAt('09:00', at('2026-12-28T10:00')), at('2026-12-29T09:00'), 'every day, when no days are given');
  });
});

describe('the agent runs a scheduled task (R-46)', () => {
  let dir: string;
  let zone: string | undefined;
  let sent: Array<MessageContent & { kind?: MessageKind; clientId?: string }>;
  let started: Array<{ root: string; task: Task }>;
  let working: string[];
  let onStart: (() => Promise<void>) | undefined;
  let online: boolean;
  let refused: string | undefined;
  let starts: boolean;
  let schedules: Schedules;
  let orders = 0;

  const make = (id = AIDE) => {
    const send = async (_: number, content: MessageContent, options: { kind?: MessageKind; clientId?: string }) => {
      if (!online || (refused && content.prompt?.kind === refused)) throw new Error('Offline.');
      sent.push({ ...content, ...options });
    };
    return new Schedules(
      { id, send } as unknown as AgentClient,
      path.join(dir, 'schedules.json'),
      async (root, _chat, task) => {
        started.push({ root, task });
        await onStart?.();
        return starts;
      },
      (root) => working.includes(root),
      () => working.length,
      () => CHAT,
      (message, sentAt, evenLate) => fromOwner.call({ client: { remember: () => true }, ownersOwn: () => true }, message, sentAt, evenLate),
    );
  };
  const restart = async (id?: number) => {
    schedules = make(id);
    await schedules.load();
  };
  const order = (schedule: ScheduleDTO) => schedules.handle({ clientId: `o${orders++}`, content: { text: 'x', schedule } } as unknown as OpenedMessage);
  const save = (id: string, change: Partial<Task> = {}) => order({ id, sentAt: Date.now(), at: '09:00', days: EVERY_DAY, text: `Do ${id}.`, repo: 'team/app', harness: 'Fake', mode: 'plan', ...change });
  const clock = async (time: string) => {
    mock.timers.setTime(at(time));
    await schedules.tick();
  };
  const ran = () => started.splice(0).map((s) => s.task.id);
  const said = () => sent.findLast((m) => m.scheduleState)!.scheduleState!;
  const notes = () => sent.flatMap((m) => (m.prompt?.kind === 'note' ? [m.text] : []));

  before(() => {
    zone = process.env.TZ;
  });
  after(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  beforeEach(async () => {
    process.env.TZ = 'Asia/Jakarta';
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-schedules-'));
    [sent, started, working, online, refused, starts, onStart] = [[], [], [], true, undefined, true, undefined];
    // A Monday.
    mock.timers.enable({ apis: ['Date'], now: at('2026-12-28T08:00') });
    schedules = make();
  });
  afterEach(async () => {
    mock.timers.reset();
    await fs.rm(dir, { recursive: true, force: true });
  });

  test('at its time, once, on its days, with the chat its message starts', async () => {
    await save('deps', { days: [1, 2] });
    assert.deepEqual(said(), [{ id: 'deps', sentAt: Date.now(), next: at('2026-12-28T09:00') }]);
    await clock('2026-12-28T08:59:59');
    assert.deepEqual(ran(), []);
    await clock('2026-12-28T09:00:10');
    const due = sent.find((m) => m.prompt?.kind === 'due')!;
    assert.deepEqual([due.text, due.prompt, due.kind], ['Do deps.', { kind: 'due', schedule: 'deps', at: at('2026-12-28T09:00') }, 'sync']);
    assert.deepEqual([started[0]!.root, started[0]!.task.mode, started[0]!.task.harness], [due.clientId, 'plan', 'Fake']);
    assert.equal(said()[0]!.next, at('2026-12-29T09:00'));
    assert.deepEqual(notes(), [], 'a run on time says nothing more');
    await clock('2026-12-28T09:00:25');
    await clock('2026-12-28T23:59');
    assert.deepEqual(ran(), ['deps'], 'once');
    await clock('2026-12-29T09:00');
    assert.deepEqual(ran(), ['deps']);
    await clock('2026-12-30T09:00');
    assert.deepEqual(ran(), [], 'not on a Wednesday');
    assert.equal(said()[0]!.next, at('2027-01-04T09:00'));
  });

  test('a task saved after its time waits for the next one', async () => {
    mock.timers.setTime(at('2026-12-28T09:00:30'));
    await save('deps');
    await clock('2026-12-28T09:01');
    assert.deepEqual(ran(), []);
    await clock('2026-12-29T09:00');
    assert.deepEqual(ran(), ['deps']);
  });

  test('two tasks at the same minute each start a chat of their own', async () => {
    await save('one');
    await save('two');
    await clock('2026-12-28T09:00');
    const roots = started.map((s) => s.root);
    assert.deepEqual(ran(), ['one', 'two']);
    assert.equal(new Set(roots).size, 2);
  });

  test('a restart keeps the tasks: it runs late the same day, once, and says so', async () => {
    await save('deps');
    await restart();
    await clock('2026-12-28T14:12');
    assert.deepEqual(ran(), ['deps']);
    assert.deepEqual(notes(), ['This task was due at 09:00, so it starts late.']);
    assert.deepEqual(said(), [{ id: 'deps', sentAt: at('2026-12-28T08:00'), next: at('2026-12-29T09:00') }]);
    await restart();
    await clock('2026-12-28T14:13');
    assert.deepEqual(ran(), [], 'a second restart on that day starts nothing again');
  });

  test('after a sleep over several days, today’s runs once and the older ones are skipped, as the list says', async () => {
    await save('deps');
    await save('weekly', { days: [2] });
    await clock('2026-12-31T10:00');
    assert.deepEqual(ran(), ['deps'], 'Thursday’s run of the daily task, and nothing of Tuesday');
    const [deps, weekly] = said() as [ScheduledTaskDTO, ScheduledTaskDTO];
    assert.deepEqual([deps.skipped, deps.next], [at('2026-12-30T09:00'), at('2027-01-01T09:00')]);
    assert.deepEqual([weekly.skipped, weekly.next], [at('2026-12-29T09:00'), at('2027-01-05T09:00')]);
    await clock('2027-01-01T09:00');
    assert.equal(said()[0]!.skipped, undefined, 'the next run on time ends the note');
  });

  test('a time a few minutes before midnight still runs at a check-in after it, and an older one is skipped', async () => {
    await save('late', { at: '23:59' });
    await clock('2026-12-29T00:01');
    assert.deepEqual([ran(), notes()], [['late'], []]);
    await clock('2026-12-29T23:59');
    assert.deepEqual(ran(), ['late'], 'and the run of the new day comes too');
    await clock('2026-12-31T00:05');
    assert.deepEqual(ran(), []);
    assert.equal(said()[0]!.skipped, at('2026-12-30T23:59'));
  });

  test('an order signed before the time and taken after it still runs that day', async () => {
    await save('old', { at: '15:00' });
    const signed = at('2026-12-28T08:59:55');
    mock.timers.setTime(at('2026-12-28T09:00:03'));
    await save('new', { sentAt: signed });
    await save('old', { sentAt: signed });
    await clock('2026-12-28T09:00:03');
    assert.deepEqual(ran(), ['old', 'new']);
  });

  test('a change of the words alone keeps the run that is due, and brings back none that was', async () => {
    await save('waits');
    await clock('2026-12-28T09:00');
    working = [started[0]!.root];
    ran();
    await clock('2026-12-29T09:00');
    mock.timers.setTime(at('2026-12-29T09:30'));
    await save('waits', { text: 'Do it well.' });
    assert.equal(said()[0]!.next, at('2026-12-29T09:00'), 'the list says that it is due');
    working = [];
    onStart = () => save('waits', { sentAt: Date.now() + 1, text: 'Do it better.' });
    await clock('2026-12-29T09:31');
    await clock('2026-12-29T09:32');
    assert.deepEqual(ran(), ['waits'], 'also when the change comes while it starts');
    process.env.TZ = 'Europe/London';
    await clock('2026-12-29T09:00');
    assert.deepEqual(ran(), [], 'it ran on that date');
  });

  test('at most a few scheduled chats work at once, and the others wait for them within the day', async () => {
    const ids = Array.from({ length: LIMITS.scheduledRuns + 2 }, (_, i) => `t${i}`);
    for (const id of ids) await save(id);
    onStart = async () => void working.push(started.at(-1)!.root);
    await clock('2026-12-28T09:00');
    assert.deepEqual(ran(), ids.slice(0, LIMITS.scheduledRuns));
    assert.deepEqual(said().map((t) => t.next), ids.map((_, i) => at(i < LIMITS.scheduledRuns ? '2026-12-29T09:00' : '2026-12-28T09:00')), 'the list says which ones are due');
    await clock('2026-12-28T09:01');
    assert.deepEqual(ran(), []);
    working.shift();
    await clock('2026-12-28T09:10');
    assert.deepEqual(ran(), [ids.at(-2)]);
    await clock('2026-12-29T00:06');
    assert.equal(said().at(-1)!.skipped, at('2026-12-28T09:00'));
  });

  test('a run whose note that it is late gets lost has started all the same', async () => {
    await save('deps');
    refused = 'note';
    await assert.rejects(clock('2026-12-28T10:00'));
    assert.deepEqual(ran(), ['deps']);
    await clock('2026-12-28T10:01');
    assert.deepEqual(ran(), []);
    assert.equal(said()[0]!.next, at('2026-12-29T09:00'));
  });

  test('a late run that its coding agent may not start on its own has had its turn, with no word that it starts late (K-420)', async () => {
    await save('deps');
    starts = false;
    await clock('2026-12-28T10:00');
    await clock('2026-12-28T10:01');
    assert.deepEqual([ran(), notes()], [['deps'], []]);
    await clock('2026-12-29T09:00');
    assert.deepEqual(ran(), ['deps'], 'the next day asks again');
  });

  test('a run is on disk before the next one starts, and two looks at once start it once', async () => {
    await save('one');
    await save('two');
    let kept: Array<{ ran?: string }> = [];
    onStart = async () => {
      kept = (JSON.parse(await fs.readFile(path.join(dir, 'schedules.json'), 'utf8')) as { tasks: typeof kept }).tasks;
    };
    mock.timers.setTime(at('2026-12-28T09:00'));
    await Promise.all([schedules.tick(), schedules.tick()]);
    assert.deepEqual(ran(), ['one', 'two']);
    assert.deepEqual(kept.map((t) => !!t.ran), [true, false]);
  });

  test('a pause it took while offline holds after a restart', async () => {
    await save('deps');
    online = false;
    await assert.rejects(save('deps', { sentAt: Date.now() + 1, paused: true }));
    online = true;
    await restart();
    await clock('2026-12-28T09:00');
    assert.deepEqual(ran(), []);
  });

  test('a task file that is lost or damaged empties the list the page shows', async () => {
    const file = path.join(dir, 'schedules.json');
    for (const harm of [() => fs.writeFile(file, '{"account":2,"tas'), () => fs.rm(file)]) {
      await save('deps', { sentAt: Date.now() + orders });
      await harm();
      await restart();
      await clock('2026-12-28T08:01');
      assert.deepEqual(said(), []);
    }
  });

  test('a paused, changed or removed task never starts as it was', async () => {
    for (const id of ['paused', 'removed', 'moved']) await save(id);
    mock.timers.setTime(at('2026-12-28T08:30'));
    await save('paused', { paused: true });
    await order({ id: 'removed', sentAt: Date.now(), remove: true });
    await save('moved', { at: '15:00' });
    assert.deepEqual(said(), [{ id: 'paused', sentAt: Date.now() }, { id: 'moved', sentAt: Date.now(), next: at('2026-12-28T15:00') }]);
    await restart();
    await clock('2026-12-28T09:00');
    assert.deepEqual(ran(), []);
    await clock('2026-12-28T15:00');
    assert.deepEqual(ran(), ['moved']);
    await save('paused');
    await clock('2026-12-28T16:00');
    assert.deepEqual(ran(), [], 'a pause that ends brings back no time it covered');
    await clock('2026-12-29T09:00');
    assert.deepEqual(ran(), ['paused']);
  });

  test('a task removed or paused while another one starts does not start after it', async () => {
    for (const id of ['first', 'second', 'third']) await save(id);
    onStart = async () => {
      onStart = undefined;
      await order({ id: 'second', sentAt: Date.now() + 1, remove: true });
      await save('third', { sentAt: Date.now() + 1, paused: true });
    };
    await clock('2026-12-28T09:00');
    assert.deepEqual(ran(), ['first']);
  });

  test('a pause or a removal counts however late it comes, and a late order to start does not (K-455)', async () => {
    for (const id of ['paused', 'removed', 'moved', 'resumed']) await save(id);
    await save('resumed', { sentAt: Date.now() + 1, paused: true });
    const [signed, early] = [at('2026-12-28T08:10'), at('2026-12-28T07:59')];
    mock.timers.setTime(at('2026-12-28T09:30'));
    await save('paused', { sentAt: signed, paused: true });
    await order({ id: 'removed', sentAt: signed, remove: true });
    await save('moved', { sentAt: signed, at: '08:20' });
    await save('moved', { sentAt: early, paused: true });
    await save('resumed', { sentAt: signed });
    await save('new', { sentAt: signed });
    await save('off', { sentAt: signed, paused: true });
    assert.deepEqual(said().map((t) => t.id), ['paused', 'moved', 'resumed']);
    await schedules.tick();
    assert.deepEqual(started.map((s) => [s.task.id, s.task.at]), [['moved', '09:00']]);
  });

  test('a late resume undoes a pause that came late too, as signed before it, and nothing else', async () => {
    for (const id of ['back', 'changed', 'again', 'held']) await save(id);
    await save('held', { sentAt: Date.now() + 1, paused: true });
    const minute = (n: number) => at('2026-12-28T08:10') + n * 60_000;
    mock.timers.setTime(at('2026-12-28T08:30'));
    for (const id of ['back', 'changed', 'again', 'held']) await save(id, { sentAt: minute(0), paused: true });
    await restart();
    await save('back', { sentAt: minute(2) });
    await save('changed', { sentAt: minute(2), text: 'Do more.' });
    await save('again', { sentAt: minute(2) });
    await save('again', { sentAt: minute(4), paused: true });
    await save('again', { sentAt: minute(2) });
    await save('held', { sentAt: minute(2) });
    await clock('2026-12-28T09:00');
    assert.deepEqual(ran(), ['back']);
  });

  test('a pause from a device whose clock is ahead counts no more than on time', async () => {
    await save('deps');
    await save('deps', { sentAt: Date.now() + 24 * 60 * 60_000, paused: true });
    await clock('2026-12-28T09:00');
    assert.deepEqual(ran(), ['deps']);
  });

  test('an older order that comes late undoes neither a pause nor a removal', async () => {
    const old = Date.now();
    mock.timers.setTime(old + 60_000);
    await save('paused', { paused: true });
    await save('removed');
    mock.timers.setTime(old + 120_000);
    await order({ id: 'removed', sentAt: Date.now(), remove: true });
    for (const id of ['paused', 'removed']) await save(id, { sentAt: old });
    await clock('2026-12-28T09:00');
    assert.deepEqual(ran(), []);
  });

  test('a task waits while its last chat still works, and is skipped when that takes the day', async () => {
    await save('deps');
    await clock('2026-12-28T09:00');
    working = [started[0]!.root];
    ran();
    await clock('2026-12-29T09:00');
    await clock('2026-12-29T09:30');
    assert.deepEqual(ran(), []);
    working = [];
    await clock('2026-12-29T09:40');
    assert.deepEqual(ran(), ['deps']);
    assert.deepEqual(notes(), ['This task was due at 09:00, so it starts late.']);
    working = [sent.findLast((m) => m.prompt?.kind === 'due')!.clientId!];
    await save('deps', { text: 'Do it well.' });
    await clock('2026-12-30T09:00');
    assert.deepEqual(ran(), [], 'a change of the task keeps its last chat in mind');
    await clock('2026-12-31T00:00');
    assert.equal(said()[0]!.skipped, at('2026-12-30T09:00'));
  });

  test('offline it starts nothing, and goes on once it can say so, under one id', async () => {
    await save('deps');
    online = false;
    await assert.rejects(clock('2026-12-28T09:00'));
    assert.deepEqual(ran(), []);
    online = true;
    await clock('2026-12-28T09:02');
    assert.deepEqual(ran(), ['deps']);
    const roots = [sent.find((m) => m.prompt?.kind === 'due')!.clientId];
    // What was on disk before the run, as after a crash that came between the two.
    const file = path.join(dir, 'schedules.json');
    const kept = JSON.parse(await fs.readFile(file, 'utf8')) as { tasks: Array<{ ran?: string; since: number }> };
    delete kept.tasks[0]!.ran;
    kept.tasks[0]!.since = at('2026-12-28T08:00');
    await fs.writeFile(file, JSON.stringify(kept));
    await restart();
    await clock('2026-12-28T09:03');
    roots.push(sent.findLast((m) => m.prompt?.kind === 'due')!.clientId);
    assert.equal(roots[0], roots[1], 'so the server keeps one message, and the agent knows the chat');
  });

  test('a clock that goes back runs nothing twice, and one that ran ahead misses nothing', async () => {
    await save('deps');
    await clock('2026-12-28T09:00:10');
    await clock('2026-12-28T08:05');
    await clock('2026-12-28T09:00');
    assert.deepEqual(ran(), ['deps']);
    await clock('2027-01-20T12:00');
    assert.deepEqual(ran(), ['deps'], 'the clock says it is that day');
    await clock('2026-12-29T08:00');
    await clock('2026-12-29T09:00');
    assert.deepEqual(ran(), ['deps'], 'back on the real day');
  });

  test('a task follows the zone of the computer, and a day that comes twice runs it once', async () => {
    await save('deps');
    await clock('2026-12-28T09:00');
    assert.deepEqual(ran(), ['deps']);
    process.env.TZ = 'Europe/London';
    await clock('2026-12-28T09:00');
    assert.deepEqual(ran(), [], 'seven hours later, on the same date');
    assert.equal(said()[0]!.next, at('2026-12-29T09:00'), 'the list names the new time');
    assert.equal(said()[0]!.skipped, undefined);
    await clock('2026-12-29T02:00');
    assert.deepEqual(ran(), [], 'nine in the old zone is not its time');
    await clock('2026-12-29T09:00');
    assert.deepEqual(ran(), ['deps']);
  });

  test('each look has Node read the zone of the computer again, and leaves a zone that was set', async () => {
    // A test cannot change the zone of the computer, and only a write to TZ makes Node read it.
    const { env } = process;
    const cleared: Array<string | symbol> = [];
    process.env = new Proxy(env, { deleteProperty: (target, key) => (cleared.push(key), Reflect.deleteProperty(target, key)) });
    try {
      await schedules.tick();
      assert.deepEqual([cleared, env.TZ], [[], 'Asia/Jakarta']);
      delete env.TZ;
      await schedules.tick();
      assert.deepEqual(cleared, ['TZ']);
    } finally {
      process.env = env;
    }
  });

  test('a time that the clocks skip or show twice runs once', async () => {
    process.env.TZ = 'Europe/London';
    mock.timers.setTime(at('2027-03-27T12:00'));
    await save('deps', { at: '01:30' });
    for (let time = at('2027-03-28T00:00'); time < at('2027-03-28T23:00'); time += 15 * 60_000) await clock(new Date(time).toISOString());
    assert.deepEqual(ran(), ['deps']);
    assert.equal(said()[0]!.next, at('2027-03-29T01:30'));
    await clock('2027-10-30T12:00');
    ran();
    for (let time = at('2027-10-31T00:00'); time < at('2027-10-31T23:00'); time += 15 * 60_000) await clock(new Date(time).toISOString());
    assert.deepEqual(ran(), ['deps']);
  });

  test('the tasks end with the agent they were given to', async () => {
    await save('deps');
    await restart(AIDE + 1);
    await clock('2026-12-28T09:00');
    assert.deepEqual(ran(), [], 'an agent paired again on this computer starts none of them');
    assert.deepEqual(sent.filter((m) => m.prompt), []);
  });

  test('it holds at most as many as the owner may set, and a new one past that changes nothing', async () => {
    for (let i = 0; i <= LIMITS.schedules; i++) await save(`t${i}`);
    assert.equal(said().length, LIMITS.schedules);
    assert.equal(said().at(-1)!.id, `t${LIMITS.schedules - 1}`);
    mock.timers.setTime(at('2026-12-28T08:01'));
    await save('t3', { paused: true });
    assert.equal(said()[3]!.next, undefined, 'one it holds can still change');
  });

  test('the list the page reads last is the newest one', async () => {
    await save('one');
    const lists: number[] = [];
    let land!: () => void;
    const slow = new Promise<void>((resolve) => (land = resolve));
    const kept = sent.push.bind(sent);
    sent.push = (...messages) => {
      lists.push(messages[0]!.scheduleState!.length);
      return kept(...messages);
    };
    const { client } = schedules as unknown as { client: { send: (...args: unknown[]) => Promise<void> } };
    const send = client.send;
    client.send = async (...args) => {
      client.send = send;
      await slow;
      await send(...args);
    };
    mock.timers.setTime(at('2026-12-28T08:01'));
    const orders = [save('two'), save('three')];
    setImmediate(land);
    await Promise.all(orders);
    assert.equal(lists.at(-1), 3);
  });

  test('an order the owner did not send, or one it took before, changes nothing', async () => {
    const refusing = new Schedules({ id: AIDE, send: async () => assert.fail('It says nothing.') } as unknown as AgentClient, path.join(dir, 'other.json'), async () => assert.fail('It starts nothing.'), () => false, () => 0, () => CHAT, () => false);
    await refusing.handle({ content: { text: 'x', schedule: { id: 'deps', sentAt: Date.now(), at: '09:00', days: [1], text: 'x', repo: 'team/app' } } } as unknown as OpenedMessage);
    mock.timers.setTime(at('2026-12-28T09:00'));
    await refusing.tick();
  });
});

test('the agent looks at its tasks right after a check-in, once each message of it is taken', async () => {
  const stop = new AbortController();
  const answers = [async () => [{ id: 1 }, { id: 2 }], () => Promise.reject(new Error('Offline.')), async () => [{ id: 3 }]];
  const client: AgentClient = Object.assign(Object.create(AgentClient.prototype), { listen: async () => undefined, sync: () => answers.shift()!() });
  const seen: Array<number | string> = [];
  const looked = () => {
    seen.push('looked');
    if (!answers.length) stop.abort();
  };
  for await (const message of client.watch(stop.signal, () => 0, looked)) seen.push(message.id);
  assert.deepEqual(seen, [1, 2, 'looked', 3, 'looked']);
});
