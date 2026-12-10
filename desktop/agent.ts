// The agent inside the desktop app (R-077, D-168). It runs as a child of the app, the agent's own
// program with its `desktop` command, not in Electron's process: the agent starts its own program
// again for the tools of a turn, which in Electron's process would be the app. A packaged app runs
// it on its own Electron as Node, so it ships no second Node (D-224).
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { answers } from '../agent/socket.ts';

/**
 * How the app runs a TypeScript file of the repository, for work on the app: through tsx's own
 * program, which hands Node its loader by absolute path. The agent starts itself again with the
 * arguments it was given, from a harness's folder, for an ACP agent's answer server; a bare
 * `--import tsx` resolves only from the repository, so that server never started.
 */
export const repoTs = (repo: string) => [path.join(repo, 'node_modules', '.bin', 'tsx')];

export class AppAgent {
  private child?: ChildProcess;
  private stopped = false;
  private timer?: NodeJS.Timeout;

  /** `argv` runs the agent's `desktop` command, which serves on `socket` and keeps its account in `account`; `env` adds to the app's environment. */
  constructor(private readonly options: { argv: string[]; socket: () => string; account: string; env?: NodeJS.ProcessEnv; cwd?: string; restartMs?: number }) {}

  /**
   * Starts the agent, unless one already answers on its socket, such as the login service's from the
   * install line: two would serve one account (D-085). True when this app runs it. The code, if any,
   * goes in its environment, never its arguments, where another account could read it.
   */
  async start(code = ''): Promise<boolean> {
    if (this.child) return true;
    // With neither an account nor a code the agent only waits, as one more process (D-227).
    if (!code && !existsSync(this.options.account)) return false;
    if (await answers(this.options.socket())) return false;
    const [command, ...args] = this.options.argv;
    const child = spawn(command!, args, { cwd: this.options.cwd, env: { ...process.env, ...this.options.env, WEBCHAT_PAIRING: code }, stdio: ['pipe', 'inherit', 'inherit'] });
    this.child = child;
    // A write after the agent exits fails with EPIPE; its restart takes the next pick.
    child.stdin!.on('error', () => undefined);
    // As a login service would: it starts again after it exits, such as when nobody approved a code.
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

  /** Starts the agent again with the code. False when this app does not run the agent. */
  async pair(code: string) {
    await this.stop();
    this.stopped = false;
    return this.start(code);
  }

  /** Whether this app runs the agent, rather than one from the install line. */
  get running() {
    return Boolean(this.child);
  }

  /**
   * Hands the agent a folder its owner picked in the app's folder window, on the agent's stdin, which
   * only this app holds (D-177). False when this app runs no agent.
   */
  pick(dir: string) {
    if (!this.child?.stdin?.writable) return false;
    this.child.stdin.write(`${dir}\n`);
    return true;
  }

  /** Stops the agent this app runs, when the app quits. */
  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    const child = this.child;
    this.child = undefined;
    if (!child) return Promise.resolve();
    return new Promise<void>((resolve) => {
      child.once('exit', () => resolve());
      child.kill();
    });
  }
}
