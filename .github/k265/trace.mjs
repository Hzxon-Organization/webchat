// Temporary, for K-265. Logs each step of a test with its time, and how late a 500 ms beat of the test's own process comes.
import childProcess from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import { AgentClient } from '../../agent/client.ts';
import { Plugin } from '../../agent/plugin.ts';

const say = (line) => appendFileSync(process.env.TRACE_FILE, `${Date.now()} ${line}\n`);
let last = Date.now();
setInterval(() => {
  const now = Date.now();
  say(`beat late ${now - last - 500} ms, load ${os.loadavg()[0].toFixed(1)}, free ${Math.round(os.freemem() / 2 ** 20)} MB`);
  last = now;
}, 500).unref();
const step = (proto, name, note = () => '') => {
  const real = proto[name];
  proto[name] = async function (...args) {
    const at = Date.now();
    const what = `${name} ${note.call(this, ...args)}`;
    say(`${what} starts`);
    try { return await real.apply(this, args); } finally { say(`${what} ends after ${Date.now() - at} ms`); }
  };
};
step(AgentClient.prototype, 'send', (_, content) => JSON.stringify(content.text).slice(0, 40));
step(AgentClient.prototype, 'request', (method, path) => `${method} ${path.replace(/[\w-]{43}/, '…')}`);
step(Plugin.prototype, 'handle', (m) => JSON.stringify(m.content?.text ?? '').slice(0, 40));
step(Plugin.prototype, 'start');
step(Plugin.prototype, 'offered');
step(Plugin.prototype, 'refreshHarnesses');
const { spawn } = childProcess;
let n = 0;
childProcess.spawn = (command, ...rest) => {
  const child = spawn(command, ...rest);
  const id = ++n;
  say(`spawn #${id} ${String(command).split('/').at(-1)}`);
  child.on('exit', (code, signal) => say(`exit #${id} ${signal ?? code}`));
  return child;
};
syncBuiltinESMExports();
