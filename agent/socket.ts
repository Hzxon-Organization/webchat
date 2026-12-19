import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';

const keys = new Map<string, string>();
export const keyOf = (socket: string) => keys.get(socket);

export const proofOf = (key: string, nonce: string) => createHmac('sha256', Buffer.from(key, 'hex')).update(nonce).digest('hex');

export const proves = (socket: string, nonce: string, proof: unknown) => {
  const key = keyOf(socket);
  return !key || (typeof proof === 'string' && proof.length === 64 && timingSafeEqual(Buffer.from(proof), Buffer.from(proofOf(key, nonce))));
};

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

export async function newPipe(home: string) {
  const name = `\\\\.\\pipe\\webchat-agent-${randomBytes(16).toString('hex')}`;
  const key = randomBytes(32).toString('hex');
  await fs.mkdir(home, { recursive: true, mode: 0o700 });
  await fs.writeFile(path.join(home, 'pipe'), JSON.stringify({ name, key }), { mode: 0o600 });
  keys.set(name, key);
  return name;
}

export const accountFile = (home: string) => path.join(home, 'laptop', 'account.json');

export const answers = (socket: string) =>
  new Promise<boolean>((resolve) => {
    const nonce = randomBytes(16).toString('hex');
    const s = net
      .connect(socket)
      .once('connect', () => {
        if (!keyOf(socket)) return s.destroy(), resolve(true);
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
