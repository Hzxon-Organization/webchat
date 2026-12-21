import { decryptContent, type MessageContent } from '../../../shared/e2ee';

export type Sealed = Parameters<typeof decryptContent>;

interface Job {
  sealed: Sealed;
  resolve: (content: MessageContent | Promise<MessageContent>) => void;
  reject: (error: Error) => void;
}

const FEW = 25;
const IDLE_MS = 10_000;

let asked: Job[] = [];
let sent: Job[][] = [];
let worker: Worker | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;

const openHere = (jobs: Job[]) => jobs.forEach((job) => job.resolve(decryptContent(...job.sealed)));

function stop() {
  worker?.terminate();
  worker = undefined;
  const left = sent.flat();
  sent = [];
  openHere(left);
}

function start() {
  const started = new Worker(new URL('./unseal.worker.ts', import.meta.url), { type: 'module' });
  started.onmessage = ({ data }: MessageEvent<Array<MessageContent | null>>) => {
    if (worker !== started) return;
    sent.shift()!.forEach((job, i) => (data[i] ? job.resolve(data[i]) : job.reject(new Error('This message did not open.'))));
    if (sent.length === 0) idle = setTimeout(stop, IDLE_MS);
  };
  started.onerror = stop;
  started.onmessageerror = stop;
  return started;
}

function flush() {
  const jobs = asked;
  asked = [];
  if (jobs.length <= FEW || typeof Worker === 'undefined') return openHere(jobs);
  clearTimeout(idle);
  sent.push(jobs);
  try {
    worker ??= start();
    worker.postMessage(jobs.map((job) => job.sealed));
  } catch {
    stop();
  }
}

// Chromium checks a signature on the calling thread, 0.15 ms each.
export function unseal(...sealed: Sealed): Promise<MessageContent> {
  if (asked.length === 0) queueMicrotask(flush);
  return new Promise((resolve, reject) => asked.push({ sealed, resolve, reject }));
}
