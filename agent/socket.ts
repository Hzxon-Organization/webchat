// Where the agent serves its commands. The desktop app imports this too, to find an agent that a
// login service already runs, since two would serve one account (R-077).
import { createHash } from 'node:crypto';
import net from 'node:net';
import path from 'node:path';

/**
 * A Unix socket in the agent's folder, whose mode keeps other accounts out. Windows has no such
 * socket, so there it is a named pipe, as agent/answer.ts uses, named after the folder.
 */
export const agentSocket = (home: string, platform: NodeJS.Platform = process.platform) =>
  platform === 'win32' ? `\\\\.\\pipe\\webchat-agent-${createHash('sha256').update(home).digest('hex').slice(0, 16)}` : path.join(home, 'keyholder.sock');

/** Whether something answers on the socket: a file nobody listens on is stale. */
export const answers = (socket: string) =>
  new Promise<boolean>((resolve) => {
    const s = net
      .connect(socket)
      .once('connect', () => (s.destroy(), resolve(true)))
      .once('error', () => resolve(false));
  });
