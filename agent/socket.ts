// Where the agent serves its commands. The desktop app imports this too, to find an agent that a
// login service already runs, since two would serve one account (R-077).
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';

/**
 * Each Windows pipe's key, by name, as `agentSocket` or `newPipe` read or made it. A client that
 * knows the key holds the keyholder to its proof; on a Unix socket the folder's mode does that.
 */
const keys = new Map<string, string>();
export const keyOf = (socket: string) => keys.get(socket);

/** The keyholder's answer to a client's nonce, which only a process that read the pipe's file can give (K-98). */
export const proofOf = (key: string, nonce: string) => createHmac('sha256', Buffer.from(key, 'hex')).update(nonce).digest('hex');

/** Whether the keyholder on `socket` proved itself, when its key is known. */
export const proves = (socket: string, nonce: string, proof: unknown) => {
  const key = keyOf(socket);
  return !key || (typeof proof === 'string' && proof.length === 64 && timingSafeEqual(Buffer.from(proof), Buffer.from(proofOf(key, nonce))));
};

/**
 * A Unix socket in the agent's folder, whose mode keeps other accounts out. Windows has no such
 * socket, so there it is a named pipe, which any account may make first under any name. Its name
 * is a random one that the agent picks at each start and keeps in `pipe` in its folder, which only
 * the owner reads, with the key the agent proves itself with (K-98). Before the first start, a
 * random name nothing serves: a fixed one, with no key to prove, another account could serve first.
 */
export const agentSocket = (home: string, platform: NodeJS.Platform = process.platform) => {
  if (platform !== 'win32') return path.join(home, 'keyholder.sock');
  try {
    const { name, key } = JSON.parse(readFileSync(path.join(home, 'pipe'), 'utf8')) as { name: string; key: string };
    keys.set(name, key);
    return name;
  } catch {
    return `\\\\.\\pipe\\webchat-agent-${randomBytes(16).toString('hex')}`;
  }
};

/** A new name and key for the Windows pipe, saved for the agent's clients. */
export async function newPipe(home: string) {
  const name = `\\\\.\\pipe\\webchat-agent-${randomBytes(16).toString('hex')}`;
  const key = randomBytes(32).toString('hex');
  await fs.mkdir(home, { recursive: true, mode: 0o700 });
  await fs.writeFile(path.join(home, 'pipe'), JSON.stringify({ name, key }), { mode: 0o600 });
  keys.set(name, key);
  return name;
}

/** The agent's account, which it has once it is paired. The desktop app starts none before (D-227). */
export const accountFile = (home: string) => path.join(home, 'laptop', 'account.json');

/** Whether a keyholder answers on the socket, and proves itself when its key is known: a file nobody listens on is stale. */
export const answers = (socket: string) =>
  new Promise<boolean>((resolve) => {
    const nonce = randomBytes(16).toString('hex');
    const s = net
      .connect(socket)
      .once('connect', () => {
        if (!keyOf(socket)) return s.destroy(), resolve(true);
        // As the updater, the one role that neither a version nor the agent's pages hold to anything.
        s.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'hello', params: { role: 'updater', version: '', nonce } })}\n`);
      })
      .once('error', () => resolve(false))
      .once('close', () => resolve(false));
    let got = '';
    s.on('data', (chunk: Buffer) => {
      got += chunk.toString();
      if (!got.includes('\n') && got.length < 1000) return;
      s.destroy();
      try {
        resolve(proves(socket, nonce, (JSON.parse(got.split('\n')[0]!) as { result?: { proof?: unknown } }).result?.proof));
      } catch {
        resolve(false);
      }
    });
  });
