import { randomBytes } from 'node:crypto';
import { rmSync } from 'node:fs';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { FOLDER_TOOLS } from './folder.ts';
import type { Turn } from './harness.ts';
import { IMAGE_TOOL, sendImage } from './permits.ts';
import { mcpInit, Peer, RpcError } from './rpc.ts';

type Schema = { type?: string; properties?: Record<string, Schema>; required?: string[]; items?: Schema; enum?: unknown[] };

export function fits(schema: Schema, value: unknown, at = 'the answer'): string | undefined {
  if (schema.enum && !schema.enum.includes(value)) return `${at}: expected one of ${schema.enum.map((v) => JSON.stringify(v)).join(', ')}`;
  const is = (type: string) => typeof value === type;
  switch (schema.type) {
    case 'object': {
      if (!value || !is('object') || Array.isArray(value)) return `${at}: expected an object`;
      const object = value as Record<string, unknown>;
      for (const name of schema.required ?? []) if (object[name] === undefined) return `${at}.${name}: required`;
      for (const [name, property] of Object.entries(schema.properties ?? {})) {
        const problem = object[name] === undefined ? undefined : fits(property, object[name], `${at}.${name}`);
        if (problem) return problem;
      }
      return;
    }
    case 'array': {
      if (!Array.isArray(value)) return `${at}: expected an array`;
      for (const [i, item] of value.entries()) {
        const problem = schema.items && fits(schema.items, item, `${at}[${i}]`);
        if (problem) return problem;
      }
      return;
    }
    case 'string':
    case 'boolean':
      return is(schema.type) ? undefined : `${at}: expected a ${schema.type}`;
    case 'number':
    case 'integer':
      return Number.isFinite(value) && (schema.type === 'number' || Number.isInteger(value)) ? undefined : `${at}: expected a${schema.type === 'integer' ? 'n integer' : ' number'}`;
  }
}

export class NoForm extends Error {
  constructor(
    message: string,
    readonly missing: string,
    readonly said: string,
    readonly reply?: string,
  ) {
    super(message);
  }
}

export const noForm = (message: string, said: string, reply = said) => new NoForm(message, 'came without the form that says how it ended', said, reply);

export function replyOf(tries: string[][]) {
  const said = tries.map((texts) => texts.map((t) => t.trim()).filter(Boolean)).find((texts) => texts.length) ?? [];
  const longest = said.reduce((a, b) => (b.length > a.length ? b : a), '');
  return [...new Set([longest, ...said.slice(-1)])].join('\n\n');
}

export function wrongForm(whose: string, problem: string, answer: unknown) {
  const { note } = Object(answer) as { note?: unknown };
  return new NoForm(`${whose} did not fit: ${problem}.`, `did not fit its form (${problem})`, typeof note === 'string' && note.trim() ? note : (JSON.stringify(answer) ?? ''));
}

/** A model fills a nullable optional with null, as Codex's does; the plugin's schemas leave it out. */
const withoutNulls = (value: unknown) =>
  value === undefined || value === null
    ? undefined
    : (JSON.parse(JSON.stringify(value), (_key, v: unknown) => (v === null ? undefined : v)) as unknown);

const dirs = new Set<string>();
process.on('exit', () => {
  for (const dir of dirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
  dirs.clear();
});

/** How the folder of an answer socket starts, in the temporary folder. */
export const SOCKET_FOLDER = 'webchat-answer-';

export async function listenForAnswers(initial: Schema = { type: 'object' }, bot?: Turn['bot']) {
  const id = randomBytes(8).toString('hex');
  const token = randomBytes(16).toString('hex');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), SOCKET_FOLDER));
  dirs.add(dir);
  const address = process.platform === 'win32' ? `\\\\.\\pipe\\webchat-answer-${id}` : path.join(dir, 's');
  const connections = new Set<net.Socket>();
  let held = true;
  let turn: { schema: Schema; resolve: (answer: unknown) => void; reject: (error: Error) => void; remind: () => boolean; shot?: Turn['shot'] } | undefined;
  // An agent lists the tool when its session opens, before any turn: MCP requires an object schema, and Hermes drops a server that serves `{}`.
  let schema: Schema = initial;
  let served: string | undefined;
  const tools = !bot ? [IMAGE_TOOL] : bot.folder ? FOLDER_TOOLS : [];

  const server = net.createServer((socket) => {
    connections.add(socket.on('close', () => connections.delete(socket)).on('error', () => undefined));
    if (!held) socket.unref();
    readline.createInterface({ input: socket }).on('line', (line) => {
      let call: { token?: string; id: number; op?: string; arguments?: unknown };
      try {
        call = JSON.parse(line) ?? {};
      } catch {
        return;
      }
      const reply = (message: object) => socket.write(`${JSON.stringify({ id: call.id, ...message })}\n`);
      if (call.token !== token) return reply({ error: 'No.' });
      if (call.op === 'schema') {
        served = JSON.stringify(schema);
        return reply({ schema, tools });
      }
      if (call.op === 'image') return void sendImage(turn?.shot, call.arguments).then((text) => reply({ text }));
      if (call.op === 'folder') {
        const { name, given } = Object(call.arguments) as { name?: unknown; given?: unknown };
        return void (bot?.folder?.(name, given) ?? Promise.resolve('You have no such tool.')).then((text) => reply({ text }));
      }
      if (!turn) return reply({ error: 'No question is waiting for an answer.' });
      const value = withoutNulls(call.arguments);
      const problem = fits(turn.schema, value);
      if (!problem) {
        turn.resolve(value);
        turn = undefined;
        return reply({ ok: true });
      }
      if (turn.remind()) return reply({ error: `${problem}. Call submit_answer again with an answer that fits.` });
      turn.reject(wrongForm("the agent's answers", problem, value));
      turn = undefined;
      reply({ error: `${problem}.` });
    })
      // readline passes a failed read on, and on Linux an answer server that exits with a reply unread resets the socket.
      .on('error', () => undefined);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(address, () => {
        server.off('error', reject);
        resolve();
      });
    });
  } catch (error) {
    server.close();
    await fs.rm(dir, { recursive: true, force: true }).finally(() => dirs.delete(dir));
    throw error;
  }

  return {
    tools,
    env: [
      { name: 'WEBCHAT_ANSWER_SOCKET', value: address },
      { name: 'WEBCHAT_ANSWER_TOKEN', value: token },
      // In the desktop app this program is the app's Electron run as Node, which only this variable makes of it (D-224).
      ...(process.versions.electron ? [{ name: 'ELECTRON_RUN_AS_NODE', value: '1' }] : []),
    ],
    ask(next: object, remind: () => boolean, shot?: Turn['shot']) {
      schema = next;
      if (served !== undefined && served !== JSON.stringify(next)) for (const socket of connections) socket.write(`${JSON.stringify({ changed: true })}\n`);
      return new Promise<unknown>((resolve, reject) => (turn = { schema: next, resolve, reject, remind, shot }));
    },
    rest() {
      turn = undefined;
    },
    hold(on: boolean) {
      held = on;
      for (const h of [server, ...connections]) on ? h.ref() : h.unref();
    },
    close() {
      for (const socket of connections) socket.destroy();
      server.close();
      return fs.rm(dir, { recursive: true, force: true }).finally(() => dirs.delete(dir));
    },
  };
}

const DESCRIPTION = 'Ends your turn with your answer. Call it once, with the answer as the arguments, and write no answer as text.';

export function runAnswerServer() {
  const socket = net.connect(process.env.WEBCHAT_ANSWER_SOCKET ?? '');
  const token = process.env.WEBCHAT_ANSWER_TOKEN;
  let next = 1;
  type Reply = { schema?: object; tools?: object[]; ok?: true; error?: string; text?: string };
  const waiting = new Map<number, (message: Reply) => void>();
  const quit = () => process.exit(0);
  socket.on('error', quit).on('close', quit);
  readline
    .createInterface({ input: socket })
    .on('line', (line) => {
      let message: Reply & { id?: number; changed?: true };
      try {
        message = JSON.parse(line) ?? {};
      } catch {
        return;
      }
      if (message.changed) peer.notify('notifications/tools/list_changed');
      else if (message.id !== undefined) {
        const done = waiting.get(message.id);
        waiting.delete(message.id);
        done?.(message);
      }
    })
    .on('error', quit);
  const call = (op: string, args?: unknown) =>
    new Promise<Reply>((resolve) => {
      waiting.set(next, resolve);
      socket.write(`${JSON.stringify({ token, id: next++, op, arguments: args })}\n`);
    });
  const peer = new Peer({
    input: process.stdin,
    output: process.stdout,
    closed: quit,
    async handle(method, params: { protocolVersion?: string; name?: string; arguments?: unknown } = {}) {
      switch (method) {
        case 'initialize':
          return mcpInit(params, true);
        case 'ping':
          return {};
        case 'tools/list': {
          const { schema, tools } = await call('schema');
          return { tools: [{ name: 'submit_answer', description: DESCRIPTION, inputSchema: schema }, ...tools!] };
        }
        case 'tools/call': {
          if (params.name === IMAGE_TOOL.name) return { content: [{ type: 'text', text: (await call('image', params.arguments)).text }] };
          if (FOLDER_TOOLS.some((tool) => tool.name === params.name)) return { content: [{ type: 'text', text: (await call('folder', { name: params.name, given: params.arguments })).text }] };
          if (params.name !== 'submit_answer') throw new RpcError(-32602, `Unknown tool ${params.name}.`);
          const { error } = await call('answer', params.arguments);
          return { content: [{ type: 'text', text: error ?? 'Received. Write nothing more.' }], ...(error && { isError: true }) };
        }
        default:
          throw new RpcError(-32601, `Unknown method ${method}.`);
      }
    },
  });
}
