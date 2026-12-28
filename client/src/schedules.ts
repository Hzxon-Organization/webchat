import type { ScheduleDTO, ScheduledTaskDTO } from '../../shared/types';
import type { ChatMessage } from './e2ee/keyring';
import type { State } from './store';

export type Task = Extract<ScheduleDTO, { at: string }>;

export interface Scheduled extends Pick<ScheduledTaskDTO, 'next' | 'skipped'> {
  task: Task;
  agent: number;
  state?: 'saving' | 'removing' | 'lost' | 'stale';
}

const ORDER_MS = 10 * 60_000;

export const DAYS: Array<[number, string]> = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];

export function daysWords(days: number[]) {
  if (days.length === 7) return 'Every day';
  const names = DAYS.filter(([day]) => days.includes(day)).map(([, name]) => name).join(', ');
  return names === 'Mon, Tue, Wed, Thu, Fri' ? 'Weekdays' : names;
}

export function foldSchedules(messages: ChatMessage[], meId: number, agent: number, pending: State['pending'] = {}, now = Date.now(), away?: number): Scheduled[] {
  const orders = new Map<string, Array<{ order: ScheduleDTO; at: number; failed: boolean }>>();
  let list: ScheduledTaskDTO[] = [];
  for (const { security, senderId, clientId, createdAt: at, schedule: order, scheduleState } of messages) {
    if (security !== 'encrypted') continue;
    if (order && senderId === meId) orders.set(order.id, [...(orders.get(order.id) ?? []), { order, at, failed: pending[clientId ?? ''] === 'failed' }]);
    if (scheduleState && senderId === agent) list = scheduleState;
  }
  return [...orders].flatMap(([id, sent]): Scheduled[] => {
    const { order, at, failed } = sent.reduce((a, b) => (b.order.sentAt > a.order.sentAt ? b : a));
    const { sentAt, next, skipped } = list.find((t) => t.id === id) ?? {};
    const held = sent.map((s) => s.order).find((o): o is Task => o.sentAt === sentAt && 'at' in o);
    if (held === order) return [{ task: held, agent, next, skipped }];
    const waits = away !== undefined && at > away && ('remove' in order || !!order.paused);
    const fresh = !failed && (waits || now - order.sentAt < ORDER_MS);
    if (fresh && 'at' in order) return [{ task: order, agent, state: 'saving' }];
    if (held) return [{ task: held, agent, next, skipped, state: fresh ? 'removing' : 'stale' }];
    return 'at' in order ? [{ task: order, agent, state: 'lost' }] : [];
  });
}
