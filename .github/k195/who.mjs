// Logs, per agent of the sleep test, when start() and loop() begin and end, and each write under sleepy near the removal.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { AsyncLocalStorage } from 'node:async_hooks';
const who = new AsyncLocalStorage();
const start = performance.now();
const say = (line) => fs.appendFileSync(process.env.TRACE_FILE, `${((performance.now() - start) / 1000).toFixed(3)} ${line}\n`);
const real = { ...fsp };
let state = 'before';
for (const name of ['writeFile', 'mkdir', 'rename', 'rm']) {
  fsp[name] = async (...args) => {
    const top = /^\/tmp\/webchat-agent-\w{6}(-moved)?$/.test(String(args[0]));
    if (top && name !== 'mkdir') { state = 'during'; say(`REMOVAL ${name} starts`); }
    const under = /webchat-agent-\w{6}\/sleepy/.test(String(args[0]));
    const from = under ? (new Error().stack ?? '').split('\n').slice(2).filter((l) => /\/agent\//.test(l)).map((l) => /at (?:async )?([\w.<>]+)?.*\/agent\/(\w+\.ts:\d+)/.exec(l)?.slice(1).join(' ')).slice(0, 4).join(' < ') : '';
    try {
      const result = await real[name](...args);
      if (under) say(`${state} ${who.getStore() ?? '-'} ${name} ${String(args[0]).split('/').slice(3).join('/')} ok | ${from}`);
      if (top && name === 'rm') { state = 'after'; say('REMOVAL ends'); }
      return result;
    } catch (error) {
      if (under && error.code !== 'EEXIST') say(`${state} ${who.getStore() ?? '-'} ${name} ${String(args[0]).split('/').slice(3).join('/')} ${error.code} | ${from}`);
      if (top) { state = 'after'; say(`REMOVAL FAILED ${error.code} ${error.path}`); }
      throw error;
    }
  };
}
syncBuiltinESMExports();
const { Plugin } = await import(`${process.cwd()}/agent/plugin.ts`);
const ids = new Map();
const idOf = (p) => ids.get(p) ?? (ids.set(p, `agent${ids.size + 1}`), ids.get(p));
for (const name of ['start', 'loop', 'goToSleep', 'wake']) {
  const was = Plugin.prototype[name];
  Plugin.prototype[name] = function (...args) {
    const id = idOf(this);
    say(`${id} ${name}() begins`);
    return who.run(id, () => was.apply(this, args)).then((r) => (say(`${id} ${name}() ends`), r), (e) => { say(`${id} ${name}() throws ${e.code ?? e.message}`); throw e; });
  };
}
