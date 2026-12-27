import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { http } from './api.ts';
import { FOLDER_TOOLS, type FolderCall } from './folder.ts';
import type { Reply } from './harness.ts';
import { IMAGE_TOOL } from './permits.ts';
import { mcpInit } from './rpc.ts';

export interface Call {
  tool_name: string;
  input: Record<string, unknown>;
  tool_use_id?: string;
}

export const APPROVE_TOOL = 'mcp__webchat__approve';
export const SEND_IMAGE = `mcp__webchat__${IMAGE_TOOL.name}`;

export const TOOL_TIMEOUT_MS = 8 * 24 * 60 * 60_000;
const KEEPALIVE_MS = 20_000;
const BODY_LIMIT = 256 * 1024;

const TOOL = {
  name: 'approve',
  description: 'Asks the owner before a tool call.',
  inputSchema: { type: 'object', properties: { tool_name: { type: 'string' }, input: { type: 'object' }, tool_use_id: { type: 'string' } }, required: ['tool_name', 'input'] },
};

const DEV_TOOL = {
  name: 'dev_server',
  description:
    'Starts this project’s dev server, such as `npm run dev`, in WebChat’s sandbox, and ends the one started before. Your shell cannot reach it: open it with the browser tools. It gets two ports, PORT and PORT_2 in its environment, and may bind and reach only those, so pass them to the servers it starts, such as `PORT=$PORT npm run dev:server & npx vite --port $PORT_2 --strictPort`. It returns once a port answers, with its output so far, and ends with your turn. The browser is headless, and its window is never narrower than 500 pixels: for a phone width, emulate a viewport such as 375x812x1,mobile,touch, at device scale 1.',
  inputSchema: { type: 'object', properties: { command: { type: 'string', description: 'The shell command that starts the dev server.' } }, required: ['command'] },
};

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

interface Asks {
  decide: (call: Call) => Promise<Reply>;
  start?: (command: string) => Promise<string>;
  image: (given: unknown) => Promise<string>;
}

type Served = Asks | { folder: FolderCall };

const deciders = new Map<string, Served>();
let listening: Promise<number> | undefined;

function listen() {
  return (listening ??= new Promise<number>((resolve) => {
    const server = http.createServer((req, res) => void handle(req, res).catch(() => res.headersSent || res.writeHead(500).end()));
    server.requestTimeout = 0;
    server.listen(0, '127.0.0.1', () => {
      server.unref();
      resolve((server.address() as { port: number }).port);
    });
  }));
}

async function handle(req: IncomingMessage, res: ServerResponse) {
  const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1];
  const served = token ? deciders.get(hashOf(token)) : undefined;
  if (!served || req.headers.origin || req.url !== '/mcp') return void res.writeHead(401).end();
  if (req.method !== 'POST') return void res.writeHead(405, { allow: 'POST' }).end();
  let body = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    body += chunk;
    if (body.length > BODY_LIMIT) return void res.writeHead(413).end();
  }
  const { id, method, params } = JSON.parse(body) as { id?: number | string; method?: string; params?: { protocolVersion?: string; name?: string; arguments?: Call & { command?: unknown; path?: unknown; caption?: unknown } } };
  const send = (message: object) => void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, ...message }));
  const reply = (result: unknown) => send({ result });
  const unknown = () => send({ error: { code: -32601, message: 'Unknown method.' } });
  if (id === undefined) return void res.writeHead(202).end();
  if (method === 'initialize') return reply(mcpInit(params));
  if (method === 'ping') return reply({});
  if ('folder' in served) {
    if (method === 'tools/list') return reply({ tools: FOLDER_TOOLS });
    return method === 'tools/call' ? reply({ content: [{ type: 'text', text: await served.folder(params?.name, params?.arguments) }] }) : unknown();
  }
  if (method === 'tools/list') return reply({ tools: [TOOL, ...(served.start ? [DEV_TOOL] : []), IMAGE_TOOL] });
  if (method === 'tools/call' && params?.name === DEV_TOOL.name && served.start && typeof params.arguments?.command === 'string') {
    const text = await served.start(params.arguments.command).catch((error: unknown) => `It did not start: ${error instanceof Error ? error.message : String(error)}`);
    return reply({ content: [{ type: 'text', text }] });
  }
  if (method === 'tools/call' && params?.name === IMAGE_TOOL.name) return reply({ content: [{ type: 'text', text: await served.image(params.arguments) }] });
  if (method !== 'tools/call' || params?.name !== TOOL.name) return unknown();
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  const beat = setInterval(() => res.write(': waiting\n\n'), KEEPALIVE_MS);
  res.on('close', () => clearInterval(beat));
  const call = params.arguments as Call;
  // Claude Code asks in Plan mode even about a tool that `--allowedTools` names.
  const answer = call.tool_name === SEND_IMAGE ? { allow: true as const } : await served.decide(call).catch((error: unknown): Reply => ({ allow: false, message: error instanceof Error ? error.message : String(error) }));
  // One text block and no structuredContent, as Claude Code requires.
  const text = JSON.stringify(answer.allow ? { behavior: 'allow', updatedInput: call.input, ...(answer.setMode && { updatedPermissions: [{ type: 'setMode', mode: answer.setMode, destination: 'session' }] }) } : { behavior: 'deny', message: answer.message });
  res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } })}\n\n`);
}

export const openApprover = (dir: string, decide: Asks['decide'], { browser, ...more }: Omit<Asks, 'decide'> & { browser?: object }) => publish(dir, { decide, ...more }, browser);

export const publishFolder = (dir: string, folder: FolderCall) => publish(dir, { folder });

async function publish(dir: string, served: Served, browser?: object) {
  const port = await listen();
  const token = randomBytes(32).toString('hex');
  const file = path.join(dir, `${hashOf(token).slice(0, 16)}.json`);
  const url = `http://127.0.0.1:${port}/mcp`;
  const server = { type: 'http', url, headers: { Authorization: `Bearer ${token}` }, timeout: TOOL_TIMEOUT_MS };
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  await fs.writeFile(file, JSON.stringify({ mcpServers: { webchat: server, ...(browser && { browser }) } }), { mode: 0o600 });
  deciders.set(hashOf(token), served);
  return {
    file,
    url,
    token,
    close: async () => {
      deciders.delete(hashOf(token));
      await fs.rm(file, { force: true });
    },
  };
}
