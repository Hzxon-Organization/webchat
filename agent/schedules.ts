import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { LIMITS, type ScheduleDTO, type ScheduledTaskDTO } from '../shared/types.ts';
import { nextAt } from './bots.ts';
import type { AgentClient, OpenedMessage } from './client.ts';
import { loadState, writeState } from './pluginFiles.ts';
import { isLate } from './runs.ts';

const LATE_MS = 5 * 60_000;

export type Task = Extract<ScheduleDTO, { at: string }>;

interface Held {
  task: Task;
  since: number;
  ran?: string;
  skipped?: number;
  last?: string;
  before?: Task;
}

const dayOf = (at: number) => new Date(at).toDateString();
const undoes = (order: Task, before?: Task) => !!before && isDeepStrictEqual({ ...order, sentAt: 0, paused: undefined }, { ...before, sentAt: 0, paused: undefined });
const timing = ({ at, days, paused }: Task) => JSON.stringify([at, days, paused]);

export class Schedules {
  private state: { account: number; tasks: Held[]; removed: string[]; told: string };
  private kept = '';
  private telling = Promise.resolve();
  private ticking = false;

  constructor(
    private readonly client: AgentClient,
    private readonly file: string,
    private readonly start: (root: string, chat: number, task: Task) => Promise<boolean>,
    private readonly works: (root: string) => boolean,
    private readonly running: () => number,
    private readonly ownerChat: () => number | undefined,
    private readonly fromOwner: (message: OpenedMessage, sentAt: number, evenLate: boolean) => boolean,
  ) {
    this.state = { account: client.id, tasks: [], removed: [], told: '[]' };
  }

  async load() {
    const kept = await loadState(this.file, { ...this.state, told: '' });
    if (kept.account === this.client.id) this.state = kept;
  }

  async handle(message: OpenedMessage) {
    const order = message.content!.schedule!;
    const { tasks, removed } = this.state;
    const held = tasks.find((t) => t.task.id === order.id);
    const evenLate = 'remove' in order || (!!held && (!!order.paused || undoes(order, held.before)));
    if (!this.fromOwner(message, order.sentAt, evenLate && order.sentAt < Date.now())) return;
    if (removed.includes(order.id) || (held && order.sentAt <= held.task.sentAt)) return;
    if ('remove' in order) {
      removed.push(order.id);
      this.state.tasks = tasks.filter((t) => t !== held);
    } else if (held && timing(order) === timing(held.task)) held.task = order;
    else {
      const before = held?.before ?? (held?.task.paused ? undefined : held?.task);
      const next = { task: order, since: Math.min(order.sentAt, Date.now()), last: held?.last, ...(order.paused && isLate(order.sentAt) && { before }) };
      if (held) tasks[tasks.indexOf(held)] = next;
      else if (tasks.length < LIMITS.schedules) tasks.push(next);
    }
    await this.keep();
    await this.tell();
  }

  async tick(now = Date.now()) {
    if (this.ticking) return;
    this.ticking = true;
    // Node keeps the time zone it started in until TZ changes.
    if (process.env.TZ === undefined) delete process.env.TZ;
    try {
      for (const held of [...this.state.tasks]) await this.look(held, now);
      await this.keep();
      await this.tell();
    } finally {
      this.ticking = false;
    }
  }

  private async look(held: Held, now: number) {
    const { task } = held;
    if (task.paused || !this.state.tasks.includes(held)) return;
    held.since = Math.min(held.since, now);
    let due: number | undefined;
    for (let at = nextAt(task.at, held.since, task.days); at <= now; at = nextAt(task.at, at, task.days)) {
      if (dayOf(at) === held.ran) continue;
      if (dayOf(at) === dayOf(now) || now - at < LATE_MS) due = at;
      else held.since = held.skipped = at;
    }
    const chat = this.ownerChat();
    if (due === undefined || chat === undefined || (held.last && this.works(held.last)) || this.running() >= LIMITS.scheduledRuns) return;
    const root = createHash('sha256').update(`${task.id} ${due}`).digest('base64url');
    await this.client.send(chat, { text: task.text, prompt: { kind: 'due', schedule: task.id, at: due } }, { kind: 'sync', clientId: root });
    const started = await this.start(root, chat, task);
    if (held.skipped !== held.since) delete held.skipped;
    Object.assign(held, { since: due, ran: dayOf(due), last: root });
    await this.keep();
    if (started && now - due >= LATE_MS) await this.client.send(chat, { text: `This task was due at ${task.at}, so it starts late.`, prompt: { kind: 'note', to: root } }, { kind: 'sync' });
  }

  private list(): ScheduledTaskDTO[] {
    return this.state.tasks.map(({ task, since, ran, skipped }) => {
      let next = nextAt(task.at, since, task.days);
      if (dayOf(next) === ran) next = nextAt(task.at, next, task.days);
      return { id: task.id, sentAt: task.sentAt, ...(!task.paused && { next }), ...(skipped && { skipped }) };
    });
  }

  private tell() {
    this.telling = this.telling.catch(() => undefined).then(async () => {
      const scheduleState = this.list();
      const told = JSON.stringify(scheduleState);
      const chat = this.ownerChat();
      if (told === this.state.told || chat === undefined) return;
      await this.client.send(chat, { text: `${scheduleState.length} scheduled tasks`, scheduleState }, { kind: 'sync' });
      this.state.told = told;
      await this.keep();
    });
    return this.telling;
  }

  private async keep() {
    const text = JSON.stringify(this.state);
    if (text === this.kept) return;
    await writeState(this.file, text);
    this.kept = text;
  }
}
