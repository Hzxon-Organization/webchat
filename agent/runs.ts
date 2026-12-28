import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { textHash } from '../shared/e2ee.ts';
import { briefText, heldDecisions, LIMITS, type CardDraftDTO, type RunReport, type RunRequest } from '../shared/types.ts';
import type { NoForm } from './answer.ts';
import { ApiError } from './api.ts';
import { clip, parts } from './drafts.ts';
import type { AgentClient, OpenedMessage, TakenRequest } from './client.ts';

export interface RunResult {
  kind?: 'done' | 'stale' | 'decision' | 'paused' | 'planned' | 'overlap';
  branch: string;
  pull?: { repo: string; number: number };
  note?: string;
  card?: CardDraftDTO;
  drafts?: CardDraftDTO[];
  waits?: string;
  options?: string[];
  slip?: NoForm;
}

export type Owed = (RunResult | { kind: 'failed'; note: string }) & { id: string; at: number };

export type Runner = (job: { request: RunRequest; taken: TakenRequest; card: string; cards: string[]; decisions: string[]; projectId: number; signal: AbortSignal }) => Promise<RunResult>;

export const REQUEST_TTL_MS = 10 * 60_000;
export const isLate = (sentAt: number) => Math.abs(Date.now() - sentAt) > REQUEST_TTL_MS;

// Node starts the message of a failed command with the whole command, local paths included.
export const saidBy = (error: unknown) => {
  const { message, cmd, stderr } = (error ?? {}) as { message?: string; cmd?: string; stderr?: string };
  const said = message === undefined ? String(error) : cmd && message.startsWith(`Command failed: ${cmd}`) ? (stderr ?? message.slice(16 + cmd.length)).trim() : message;
  return said.replaceAll(os.homedir() + path.sep, `~${path.sep}`);
};
export const messageOf = (error: unknown) => saidBy(error) || 'A program on this machine failed and gave no reason.';

const OWED_MS = 7 * 24 * 60 * 60_000;
const refused = (error: unknown) => error instanceof ApiError && [400, 403, 404, 413].includes(error.status);
const cardOf = (run: RunRequest) => `${run.docId}/${run.section}`;

export class Runs {
  private readonly current = new Map<string, { run: RunRequest; message: number; stop: AbortController }>();
  readonly cancelled = new Set<number>();
  private readonly sending = new Map<number, Promise<void>>();

  constructor(
    private readonly client: AgentClient,
    private readonly runner: Runner,
    private readonly refuse: (run: RunRequest) => Promise<string | undefined> = async () => undefined,
    private readonly onFail: (taken: TakenRequest, note: string) => Promise<void> = async () => undefined,
    private readonly onChange: () => void = () => undefined,
    private readonly onRestart: (taken: TakenRequest) => Promise<RunResult | undefined> = async () => undefined,
  ) {}

  get running() {
    return [...this.current.values()].map((c) => c.run);
  }

  get active() {
    return [...this.current.values()].map((c) => c.message);
  }

  async recover() {
    for (const left of this.client.running) {
      if (left.owed) continue;
      const kept = await this.onRestart(left);
      await (kept ? this.done(left, kept) : this.fail(left, 'The daemon stopped during the run.'));
      await this.client.saveRunning(this.client.running.filter((t) => t !== left));
    }
  }

  async resend() {
    for (const message of new Set(this.client.running.flatMap((t) => (t.owed ? [t.message] : [])))) await this.sendOwed(message);
  }

  async handle(message: OpenedMessage) {
    const run = message.content?.run;
    if (message.security !== 'encrypted' || !run) return;
    if (run.kind === 'cancel') {
      if (message.senderId !== this.client.owner) return;
      this.cancelled.add(run.request);
      for (const c of this.current.values()) if (c.message === run.request) c.stop.abort();
      return;
    }
    if (run.kind !== 'request' || run.runtime !== this.client.id) return;
    if (!this.client.remember(message.clientId ?? '', run.sentAt ?? 0)) return;
    const taken: TakenRequest = { message: message.id, conversation: message.conversationId, card: run.card, ...(message.clientId && { clientId: message.clientId }) };
    const failed = (note: string) => this.fail(taken, note);
    if (message.senderId !== this.client.owner) {
      return failed(`Only ${this.client.users.get(this.client.owner!)?.displayName ?? 'my owner'} hands cards to me.`);
    }
    if (!run.sentAt || Math.abs(Date.now() - run.sentAt) > REQUEST_TTL_MS) return failed('I got this more than 10 minutes after you sent it. Open the card again and press Start.');
    if (!run.hash) return failed('Reload WebChat, then open the card again and press Start.');
    if (this.current.has(cardOf(run))) return failed(`${run.card} is already running.`);
    return this.execute(taken, run, async (signal) => {
      const refused = await this.refuse(run);
      if (refused) throw new Error(refused);
      const doc = this.client.docs.find((d) => d.id === run.docId);
      const projectId = doc && this.client.conversations.get(doc.conversationId)?.projectId;
      const sections = doc ? await this.client.sections(doc) : [];
      const card = sections.find((s) => s.id === run.section);
      if (!projectId || !card) throw new Error('I can’t find that card on the board anymore. Open it again and press Start.');
      const { decisions } = await this.client.boardDocs(projectId);
      const held = decisions ? (await this.client.sections(decisions)).map((s) => s.text) : [];
      if ((await textHash(briefText(card.text, held))) !== run.hash) throw new Error('The card or a decision changed since you opened it. Open the card again and press Start.');
      await this.report(taken, { kind: 'claimed' }, `I am on ${run.card}: ${run.title}`).catch(() => undefined);
      return this.runner({ request: run, taken, card: card.text, cards: sections.map((s) => s.text), decisions: heldDecisions(held), projectId, signal });
    });
  }

  async follow(taken: TakenRequest, run: RunRequest, why: string, last: RunResult, work: (signal: AbortSignal) => Promise<RunResult>) {
    if (this.current.has(cardOf(run))) return false;
    await this.execute(taken, run, async (signal) => {
      await this.sendOwed(taken.message);
      await this.report(taken, { kind: 'fixing', note: why, branch: last.branch, pull: last.pull }, `I am back on ${run.card}: ${why}`).catch(() => undefined);
      return work(signal);
    });
    return true;
  }

  async fail(taken: TakenRequest, note: string) {
    await this.onFail(taken, note);
    await this.tell(taken, { kind: 'failed', note });
  }

  private async execute(taken: TakenRequest, run: RunRequest, work: (signal: AbortSignal) => Promise<RunResult>) {
    const stop = new AbortController();
    const card = cardOf(run);
    this.current.set(card, { run, message: taken.message, stop });
    this.onChange();
    try {
      const ended = await this.client
        .saveRunning([...this.owedOr(taken.message), taken])
        .then(() => work(stop.signal))
        .then((result) => () => this.done(taken, result), (error: unknown) => () => this.fail(taken, messageOf(error)));
      await ended();
    } finally {
      this.current.delete(card);
      this.onChange();
    }
    await this.client.saveRunning(this.owedOr(taken.message));
  }

  private owedOr(message: number) {
    return this.client.running.filter((t) => t.message !== message || t.owed);
  }

  async done(taken: TakenRequest, result: RunResult) {
    await this.tell(taken, result);
  }

  private async tell(taken: TakenRequest, result: RunResult | { kind: 'failed'; note: string }) {
    const owed: Owed = { ...result, id: randomUUID(), at: Date.now() };
    await this.client.saveRunning([...this.owedOr(taken.message), { ...taken, owed }]).catch(() => undefined);
    await this.sendOwed(taken.message);
  }

  private sendOwed(message: number) {
    const going = this.sending.get(message) ?? Promise.resolve().then(() => this.sendEach(message));
    this.sending.set(message, going);
    return going;
  }

  private async sendEach(message: number) {
    try {
      for (let next; (next = this.client.running.find((t) => t.message === message && t.owed)); ) {
        const { owed, ...taken } = next as TakenRequest & { owed: Owed };
        const settled = await this.send(taken, owed).then(() => true, (error: unknown) => refused(error) || Date.now() - owed.at > OWED_MS);
        if (!settled) return;
        await this.client.saveRunning(this.client.running.filter((t) => t.owed?.id !== owed.id));
      }
    } finally {
      this.sending.delete(message);
    }
  }

  private async send(taken: TakenRequest, owed: Owed) {
    let sent = 0;
    const nextId = () => `${owed.id}-${sent++}`;
    if (owed.kind === 'failed') return void (await this.report(taken, { kind: 'failed', note: owed.note }, `I could not run ${taken.card}: ${owed.note}`, nextId));
    const { kind = 'done', branch, pull, note, card, drafts = [], waits, options, slip } = owed;
    const text = {
      done: `I finished ${taken.card} on ${branch}${pull ? ` (${pull.repo}#${pull.number})` : ''}.${note ? ` ${note}` : ''}`,
      stale: `${taken.card} no longer holds: ${note}.`,
      decision: `${taken.card} needs a decision first: ${card?.title}. Add it on the board, then tell me to go on.`,
      paused: `${slip ? `I paused ${taken.card}: my last answer ${slip.missing}.${note ? ` ${note}` : ''}` : note ? `I paused ${taken.card}. ${note}` : `I stopped ${taken.card} as you asked.`} What I committed is on ${branch}${pull ? ` (${pull.repo}#${pull.number})` : ''}, and I keep where I was. Tell me ${slip || note ? 'how to go on' : 'what to change'}, or start the card over.${slip?.said ? `\n\nMy last words:\n\n${slip.said}` : ''}`,
      planned: `Before I start ${taken.card}, I ask you: ${note}\n\nAnswer, or say go.`,
      overlap: `${taken.card} waits for ${waits}: ${note}. The owners of the two cards choose on ${taken.card}: wait for ${waits}, stack on it, or fold into it.`,
    }[kind];
    await this.report(taken, { kind, branch, pull, card, waits, options, ...(note && { note }) }, text, nextId);
    for (const draft of drafts) await this.report(taken, { kind: 'draft', card: draft }, `${draft.kind === 'D' ? 'Decision' : 'Card'} draft: ${draft.title}`, nextId);
  }

  async report(taken: TakenRequest, reply: Omit<RunReport, 'request'>, text: string, nextId: () => string = randomUUID) {
    const said = parts(text, LIMITS.docSectionLength);
    const last = said.pop()!;
    for (const part of said) await this.client.send(taken.conversation, { text: part, run: { kind: 'note', request: taken.message, more: true } }, { clientId: nextId() });
    return this.client.send(taken.conversation, { text: last, run: { ...reply, ...(reply.note && { note: clip(reply.note, LIMITS.runNoteLength) }), request: taken.message } }, { clientId: nextId() });
  }
}
