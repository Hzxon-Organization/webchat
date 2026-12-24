import type { ChildProcess } from 'node:child_process';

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
  release?: () => void;

  get held() {
    return this.holds > 0;
  }

  async during<T>(work: Promise<T>) {
    this.holds++;
    try {
      return await work;
    } finally {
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

export const hold = (child: ChildProcess, on: boolean) => ([child, child.stdin, child.stdout] as unknown as Array<{ ref(): void; unref(): void }>).forEach((h) => (on ? h.ref() : h.unref()));

export function watchdog(ms: number, quiet: Quiet, stalled: () => void) {
  let timer: NodeJS.Timeout | undefined;
  const arm = () => {
    clearTimeout(timer);
    timer = quiet.held ? undefined : setTimeout(stalled, ms);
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
