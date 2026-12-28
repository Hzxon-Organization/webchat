import { execFile, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';

export interface Final {
  text: string;
  error: boolean;
  session?: string;
  answer?: unknown;
  misfit?: boolean;
  unprompted?: true;
}

export const IDLE_MS = 2 * 60 * 60_000;

export class Quiet {
  private holds = 0;
  private since = 0;
  private past = 0;
  release?: () => void;

  get held() {
    return this.holds > 0;
  }

  get ms() {
    return this.past + (this.held ? performance.now() - this.since : 0);
  }

  async during<T>(work: Promise<T>) {
    if (!this.held) this.since = performance.now();
    this.holds++;
    try {
      return await work;
    } finally {
      if (this.holds === 1) this.past = this.ms;
      if (--this.holds === 0) this.release?.();
    }
  }
}

const kept = new Set<ChildProcess>();
process.on('exit', () => kept.forEach((child) => child.kill()));

export function keep(child: ChildProcess) {
  kept.add(child);
  child.on('close', () => kept.delete(child));
}

/** A shell that starts a program with `&` and exits leaves it to process 1, so only its environment still names its session. */
export async function endLeft(session: string) {
  if (process.platform === 'win32') return;
  const { stdout } = await promisify(execFile)('ps', ['axeww', '-o', 'pid=,ppid=,command='], { maxBuffer: 64 << 20 });
  for (const line of stdout.split('\n')) {
    const [pid, parent, ...words] = line.trim().split(/\s+/);
    if (Number(parent) === process.pid || !words.includes(`WEBCHAT_SESSION=${session}`)) continue;
    try {
      process.kill(Number(pid));
    } catch {}
  }
}

export const hold = (child: ChildProcess, on: boolean) => ([child, child.stdin, child.stdout] as unknown as Array<{ ref(): void; unref(): void }>).forEach((h) => (on ? h.ref() : h.unref()));

export function watchdog(ms: number, quiet: Quiet, stalled: () => void) {
  let timer: NodeJS.Timeout | undefined;
  // On a Mac, Node's clock counts the time the machine sleeps, when no program can print.
  const wait = (left: number) => {
    const step = Math.min(left, 60_000);
    timer = setTimeout(() => (left > step ? wait(left - step) : quiet.held || stalled()), step);
  };
  const arm = () => {
    clearTimeout(timer);
    wait(ms);
  };
  quiet.release = arm;
  arm();
  return {
    arm,
    stop() {
      clearTimeout(timer);
      quiet.release = undefined;
    },
  };
}
