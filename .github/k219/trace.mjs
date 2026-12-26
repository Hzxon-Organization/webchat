// Temporary, for K-219. Logs what the test of an image sent mid-turn does, with the time of each step.
import childProcess from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { AgentClient } from '../../agent/client.ts';

const file = process.env.TRACE_FILE;
const say = (line) => appendFileSync(file, `${Date.now()} test ${line}\n`);
const child = fileURLToPath(new URL('./child.mjs', import.meta.url));
let beat;
let last;
const start = () => {
  last = Date.now();
  beat = setInterval(() => {
    const now = Date.now();
    say(`beat late ${now - last - 500} ms, load ${os.loadavg()[0].toFixed(1)}, free ${Math.round(os.freemem() / 2 ** 20)} MB`);
    last = now;
  }, 500).unref();
};
const short = (command, args) => [command, ...(Array.isArray(args) ? args : [])].map((a) => String(a).split('/').at(-1).slice(0, 40)).join(' ').slice(0, 160);
let n = 0;
for (const name of ['spawn', 'execFile']) {
  const real = childProcess[name];
  const traced = (command, args, options, ...rest) => {
    if (!beat) return real(command, args, options, ...rest);
    const id = ++n;
    if (name === 'spawn') options = { ...options, env: { ...(options?.env ?? process.env), NODE_OPTIONS: `--import ${child}` } };
    const at = Date.now();
    const started = real(command, args, options, ...rest);
    say(`${name} #${id} pid ${started.pid} took ${Date.now() - at} ms: ${short(command, args)}`);
    started.on('exit', (code, signal) => say(`exit #${id} pid ${started.pid} ${signal ?? code}`));
    return started;
  };
  // promisify(execFile) takes its form from this symbol.
  const custom = Object.getOwnPropertySymbols(real).find((s) => s.description === 'nodejs.util.promisify.custom');
  if (custom) traced[custom] = (...args) => { const p = real[custom](...args); if (beat) { const id = ++n; say(`execFile #${id} pid ${p.child.pid}: ${short(args[0], args[1])}`); p.child.on('exit', (code) => say(`exit #${id} ${code}`)); } return p; };
  childProcess[name] = traced;
}
syncBuiltinESMExports();

const { send, sync, uploadFile } = AgentClient.prototype;
const who = (client) => client.file.username;
AgentClient.prototype.send = async function (chat, content, options) {
  const alice = who(this) === 'alice';
  if (alice && content.text === 'Order a drink.' && beat) { clearInterval(beat); beat = undefined; }
  if (alice && (content.text === 'Show me the sales.' || (/^Run K-(8|9)$/.test(content.text) && beat))) {
    if (!beat) start();
    say(`TURN ${content.text} ${content.prompt?.harness ?? content.run?.harness} ${content.prompt?.mode ?? ''}${content.prompt?.agent ? 'mention' : ''}`);
  }
  if (!beat) return send.call(this, chat, content, options);
  const what = `${who(this)} send ${JSON.stringify(content.text).slice(0, 40)}`;
  say(`${what} starts`);
  try { return await send.call(this, chat, content, options); } finally { say(`${what} ends`); }
};
AgentClient.prototype.uploadFile = async function (...args) {
  if (!beat) return uploadFile.apply(this, args);
  say('upload starts');
  try { return await uploadFile.apply(this, args); } finally { say('upload ends'); }
};
AgentClient.prototype.sync = async function (...args) {
  if (!beat) return sync.apply(this, args);
  say(`${who(this)} sync starts`);
  try { return await sync.apply(this, args); } finally { say(`${who(this)} sync ends`); }
};
process.on('exit', () => beat && say('PROCESS EXIT with the test still open'));
