import os from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { permitHash, textHash } from '../shared/e2ee.ts';
import { ASK_WAIT_MS, fileTypeOf, LIMITS, type PermitDTO } from '../shared/types.ts';
import { ApiError } from './api.ts';
import type { AgentClient, OpenedMessage } from './client.ts';
import { parts } from './drafts.ts';
import type { Ask, Reply, Turn } from './harness.ts';
import { REQUEST_TTL_MS } from './runs.ts';
import { Quiet } from './runner.ts';

const OPEN = 3;
const PER_RUN = 25;
const DETAIL = 1500;

export const fitsCard = ({ detail, questions }: Pick<Ask, 'detail' | 'questions'>) => detail.length <= (questions ? LIMITS.messageLength : DETAIL);

const NO = {
  owner: 'Your owner said no. Do not try it again: do something else, or stop.',
  many: 'Your owner was asked too many times. Do not ask again: do something else, or stop.',
  long: 'That is too long for your owner to read whole. Do it in smaller steps.',
  answer: 'Your owner gave no answer here. Go on without it, or ask in your reply if you need it.',
  plan: 'Your owner did not approve the plan. Do not carry it out: ask them what to change, and stop.',
};

const SHOTS = 12;
export const SEND_GAP_MS = 400;
// Hermes 1.0.8 ends a tool call after 30 seconds.
export const IMAGE_WAIT_MS = 20_000;

const FITS = `at most ${LIMITS.photoPixels} pixels on its longer side and ${LIMITS.fileBytes / 1024 / 1024} MB`;

export const IMAGE_TOOL = {
  name: 'send_image',
  description: `Shows your owner a PNG image, such as a screenshot or a chart, in your chat with them. It arrives at once and your turn goes on. The file must be in your working folder or a temporary folder: put one you make only to show in a temporary folder. It must be ${FITS}. Send at most ${SHOTS} in a turn.`,
  inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'The PNG file.' }, caption: { type: 'string', description: 'What it shows, in a line.' } }, required: ['path', 'caption'] },
};

export const SHOT = {
  sent: 'Sent. Your owner sees it in your chat with them. Go on.',
  slow: 'The image is still on its way and reaches your owner by itself. Do not send it again. Go on.',
  many: `You sent ${SHOTS} images, the most for one turn or card run. Send no more.`,
  missing: 'There is no file at that path. Give the full path of the PNG file.',
  outside: `That file is outside your working folder and the temporary folders, so nothing was sent. Copy it to a temporary folder, such as ${os.tmpdir()}, and send the copy.`,
  type: 'That is not a PNG file. Save the image as a PNG and send that.',
  size: `That image is too large. Make a smaller PNG copy, ${FITS}, and send the copy.`,
  off: 'This WebChat server keeps no files, so it takes no images. Do not send any.',
  full: 'WebChat’s server takes no more files from this agent for now. Send no more images.',
  busy: 'WebChat’s server asked the agent to slow down. Wait a minute before the next image.',
  failed: 'The image did not send. Go on without it.',
  ended: 'Nothing was sent. An image goes out only while you answer your owner in their own chat with you, or run their card. Say in your answer where the file is.',
};

export async function sendImage(shot: Turn['shot'], given: unknown) {
  const { path, caption = '' } = Object(given) as { path?: unknown; caption?: unknown };
  return (await shot?.(String(path), String(caption))) ?? SHOT.ended;
}

const FULL = ['own_upload_limit', 'own_storage_full', 'upload_limit', 'storage_full'];

function pngSize(bytes: Uint8Array) {
  if (fileTypeOf('image.png', bytes) !== 'image/png' || bytes.length < 24 || String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR') return;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

type What = Extract<PermitDTO, { kind: 'question' }>['what'];
const WHAT: Record<Ask['kind'], What> = { execute: 'run', edit: 'edit', delete: 'edit', move: 'edit', read: 'read', search: 'read', fetch: 'fetch', think: 'other', switch_mode: 'other', other: 'other' };
const WORDS: Record<What, string> = { run: 'run a command', edit: 'change a file', read: 'read a file', fetch: 'reach the web', other: 'use a tool' };

type Decision = 'once' | 'run' | 'deny' | 'stopped';

type Answer = { decision: Decision; answers?: string[] };

interface Pending {
  chat: number;
  seen: string;
  at: number;
  thread: string;
  settle: (answer: Answer | Error) => void;
}

export class Unanswered extends Error {}

export class Permits {
  private readonly pending = new Map<string, Pending>();
  private readonly grants = new Map<string, Set<string>>();
  private readonly asked = new Map<string, number>();
  private readonly shots = new Map<string, number>();
  private paced: Promise<unknown> = Promise.resolve();
  private readonly active = new Set<string>();

  constructor(
    private readonly client: AgentClient,
    private readonly owns: (message: OpenedMessage) => boolean,
    private readonly onChange: () => void = () => undefined,
  ) {}

  waiting(thread: string) {
    return [...this.pending.values()].some((p) => p.thread === thread);
  }

  private say(chat: number, to: string, outcome: Extract<PermitDTO, { kind: 'settled' }>['outcome']) {
    const text = { allowed: 'Allowed.', allowedForRun: 'Allowed for this run.', denied: 'Denied.', expired: 'No answer came within 7 days.', stopped: 'Stopped.', stale: 'That answer is older than 10 minutes. Answer again.' }[outcome];
    return this.client.send(chat, { text, permit: { kind: 'settled', to, outcome } }).catch(() => undefined);
  }

  forTurn({ session, chat, thread, elsewhere }: { session: string; chat: number; thread: { request: number } | { to: string }; elsewhere?: boolean }) {
    const quiet = new Quiet();
    const mine = new Set<string>();
    const threadKey = 'request' in thread ? `run:${thread.request}` : `chat:${thread.to}`;
    let open = 0;
    let over = false;
    this.active.add(session);
    const note = (more?: true) => ('request' in thread ? { run: { kind: 'note' as const, request: thread.request, ...(more && { more }) } } : { prompt: { kind: 'note' as const, to: thread.to } });
    const ask = async (action: Ask): Promise<Reply> => {
      const { questions, plan, unshown, once } = action;
      if (!unshown && !fitsCard(action)) return { allow: false, message: NO.long };
      const key = [action.tool, action.kind, plan ?? action.detail, action.auto].join('\n');
      if (!once && !unshown && this.grants.get(session)?.has(key)) return { allow: true };
      const total = (this.asked.get(session) ?? 0) + 1;
      if (open >= OPEN || total > PER_RUN) return { allow: false, message: NO.many };
      this.asked.set(session, total);
      if (unshown) {
        const text = `Your agent asked something WebChat cannot show, so it goes on without your answer:\n\n${action.detail}`;
        await this.client.send(chat, { text: text.slice(0, LIMITS.messageLength), ...note() }).catch(() => undefined);
        return { allow: false, message: NO.answer };
      }
      open++;
      try {
        const what = WHAT[action.kind];
        let { detail } = action;
        let shown = detail;
        if (plan !== undefined) {
          const said = parts(plan);
          for (const [i, text] of said.entries()) await this.client.send(chat, { text, ...note(i < said.length - 1 || undefined) });
          shown = `The plan is above. Allow lets your agent carry it out${action.auto ? ' in Auto' : ''}.`;
          detail = `${shown}\nPlan fingerprint ${(await textHash(plan)).slice(0, 12)}`;
          if (over) return { allow: false, message: NO.plan };
        }
        const question: Extract<PermitDTO, { kind: 'question' }> = { kind: 'question', ...thread, what, detail, ...(questions && { questions }), expires: Date.now() + ASK_WAIT_MS };
        const sent = await this.client.send(chat, { text: `Your agent asks ${questions ? 'you' : `your permission to ${plan === undefined ? WORDS[what] : 'carry out its plan'}`}:\n${shown}`, permit: question });
        const cid = sent.clientId!;
        mine.add(cid);
        const seen = await permitHash(question);
        const answer = quiet.during(
          new Promise<Answer>((resolve, reject) => {
            this.pending.set(cid, { chat, seen, at: Date.now(), thread: threadKey, settle: (a) => (a instanceof Error ? reject(a) : resolve(a)) });
            if (!over) this.onChange();
          }),
        );
        if (over) done();
        const { decision: picked, answers } = await answer;
        const decision = once && picked === 'run' ? 'once' : picked;
        if (questions && decision !== 'stopped') {
          const answered = decision !== 'deny' && answers?.length === questions.length;
          void this.say(chat, cid, answered ? 'allowed' : 'denied');
          return answered ? { allow: true, answers } : { allow: false, message: NO.answer };
        }
        if (decision === 'run') (this.grants.get(session) ?? this.grants.set(session, new Set()).get(session)!).add(key);
        void this.say(chat, cid, { once: 'allowed', run: 'allowedForRun', deny: 'denied', stopped: 'stopped' }[decision] as 'allowed');
        return decision === 'once' || decision === 'run' ? { allow: true } : { allow: false, message: plan === undefined ? NO.owner : NO.plan };
      } finally {
        open--;
      }
    };
    const shot = async (png: Uint8Array<ArrayBuffer>, caption: string): Promise<string> => {
      if (over || elsewhere) return SHOT.ended;
      const size = pngSize(png);
      if (!size) return SHOT.type;
      if (png.length > LIMITS.fileBytes || !size.width || !size.height || Math.max(size.width, size.height) > LIMITS.photoPixels) return SHOT.size;
      const total = (this.shots.get(session) ?? 0) + 1;
      if (total > SHOTS) return SHOT.many;
      this.shots.set(session, total);
      const send = this.paced.then(async () => {
        const { id, key, hash } = await this.client.uploadFile(chat, png);
        const text = `📷 ${caption.slice(0, 300) || 'Image'}`;
        await this.client.send(chat, { text, file: { id, key, hash, name: 'image.png', type: 'image/png', size: png.length, ...size }, ...note() }, { fileId: id });
      });
      this.paced = send.catch(() => undefined).then(() => sleep(SEND_GAP_MS));
      let late = false;
      const reply = send.then(
        () => SHOT.sent,
        (error: unknown) => {
          if (late) void this.client.send(chat, { text: `An image did not reach you: ${caption.slice(0, 300)}`, ...note() }).catch(() => undefined);
          if (!(error instanceof ApiError)) return SHOT.failed;
          if (error.code === 'files_off') return SHOT.off;
          if (FULL.includes(error.code ?? '')) return SHOT.full;
          return error.status === 429 ? SHOT.busy : SHOT.failed;
        },
      );
      let timer: NodeJS.Timeout;
      const slow = new Promise<string>((resolve) => (timer = setTimeout(() => ((late = true), resolve(SHOT.slow)), IMAGE_WAIT_MS)));
      return Promise.race([reply, slow]).finally(() => clearTimeout(timer));
    };
    const done = () => {
      over = true;
      this.active.delete(session);
      let changed = false;
      for (const cid of mine) {
        this.pending.get(cid)?.settle({ decision: 'stopped' });
        if (this.pending.delete(cid)) changed = true;
      }
      if (changed) this.onChange();
    };
    return { ask, quiet, done, shot };
  }

  async answer(message: OpenedMessage) {
    const permit = message.content?.permit;
    if (permit?.kind !== 'answer' || !this.owns(message) || !this.client.remember(message.clientId ?? '', permit.sentAt)) return;
    const pending = this.pending.get(permit.to);
    if (!pending || pending.chat !== message.conversationId) return;
    if (Math.abs(Date.now() - permit.sentAt) > REQUEST_TTL_MS) return void (await this.say(pending.chat, permit.to, 'stale'));
    if (permit.seen !== pending.seen) return;
    this.pending.delete(permit.to);
    this.onChange();
    pending.settle(permit);
  }

  async expire(now = Date.now()) {
    for (const [cid, pending] of [...this.pending]) {
      if (now - pending.at <= ASK_WAIT_MS) continue;
      this.pending.delete(cid);
      this.onChange();
      pending.settle(new Unanswered('No answer came within 7 days.'));
      await this.say(pending.chat, cid, 'expired');
    }
  }

  drop(session: string) {
    this.grants.delete(session);
    this.asked.delete(session);
    this.shots.delete(session);
  }

  sweep(live: Set<string>) {
    for (const session of [...this.grants.keys(), ...this.asked.keys(), ...this.shots.keys()]) if (!live.has(session) && !this.active.has(session)) this.drop(session);
  }
}
