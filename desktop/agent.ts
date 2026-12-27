import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { answers } from '../agent/socket.ts';

export const repoTs = (repo: string) => [path.join(repo, 'node_modules', '.bin', 'tsx')];

export class AppAgent {
  private child?: ChildProcess;
  private stopped = false;
  private stops = 0;
  private leaving = Promise.resolve();
  private timer?: NodeJS.Timeout;

  constructor(private readonly options: { argv: string[]; socket: () => string; account: string; env?: NodeJS.ProcessEnv; cwd?: string; restartMs?: number }) {}

  async start(code = ''): Promise<boolean> {
    if (this.child) return true;
    if (!code && !existsSync(this.options.account)) return false;
    const { stops } = this;
    if ((await answers(this.options.socket())) || stops !== this.stops) return false;
    if (this.child) return true;
    const [command, ...args] = this.options.argv;
    const child = spawn(command!, args, { cwd: this.options.cwd, env: { ...process.env, ...this.options.env, WEBCHAT_PAIRING: code }, stdio: ['pipe', 'inherit', 'inherit'] });
    this.child = child;
    // A write after the agent exits fails with EPIPE; its restart takes the next pick.
    child.stdin!.on('error', () => undefined);
    const gone = () => {
      if (this.child !== child) return;
      this.child = undefined;
      if (!this.stopped) this.timer = setTimeout(() => void this.start(), this.options.restartMs ?? 10_000);
    };
    child.once('exit', gone);
    // A program that is missing or cannot run never exits: without this the app would stop on the error.
    child.once('error', (error) => {
      console.error(error);
      gone();
    });
    return true;
  }

  async pair(code: string) {
    const stopping = this.stop();
    const { stops } = this;
    await stopping;
    if (stops !== this.stops) return false;
    this.stopped = false;
    return this.start(code);
  }

  get running() {
    return Boolean(this.child);
  }

  pick(dir: string) {
    if (!this.child?.stdin?.writable) return false;
    this.child.stdin.write(`${dir}\n`);
    return true;
  }

  stop() {
    this.stopped = true;
    this.stops++;
    clearTimeout(this.timer);
    const child = this.child;
    this.child = undefined;
    if (child)
      this.leaving = new Promise((resolve) => {
        child.once('exit', () => resolve());
        child.kill();
      });
    return this.leaving;
  }
}
