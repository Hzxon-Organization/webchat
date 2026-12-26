// Temporary, for K-195: logs each try for a watch.lock in the agent suite's folder, and the folder's removal.
// With CUT set, the 60 s an agent waits between two tries end as the removal starts, and the next ones last 1 ms.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import tp from 'node:timers/promises';
import { syncBuiltinESMExports } from 'node:module';
const start = performance.now();
const say = (line) => fs.appendFileSync(process.env.TRACE_FILE, `${process.pid} ${((performance.now() - start) / 1000).toFixed(3)}s ${line}\n`);
const cut = !!process.env.CUT;
const waits = new Set();
const suite = /^\/tmp\/webchat-agent-\w{6}(-moved)?$/;
let state = 'before';
const { writeFile, rename, rm } = fsp;
fsp.writeFile = (...args) => {
  const done = writeFile(...args);
  if (/^\/tmp\/webchat-agent-\w{6}\/(plugin|sleepy)\/watch\.lock$/.test(String(args[0]))) {
    const when = state;
    const tell = (result) => (when !== 'before' && result === 'EEXIST') || say(`lock ${when} removal: ${result} ${args[0]}`);
    done.then(() => tell('WROTE'), (error) => tell(error.code));
  }
  return done;
};
const removal = (name, real) => async (...args) => {
  if (!suite.test(String(args[0]))) return real(...args);
  state = 'during';
  waits.forEach((end) => end());
  say(`${name} ${args[0]} starts`);
  try {
    const result = await real(...args);
    if (name === 'rm') say(`rm ${args[0]} ends`);
    return result;
  } catch (error) {
    say(`${name} FAILED ${error.code} ${error.path}, which holds ${fs.readdirSync(error.path)}`);
    throw error;
  } finally {
    if (name === 'rm') state = 'after';
  }
};
fsp.rename = removal('rename', rename);
fsp.rm = removal('rm', rm);
const sleep = tp.setTimeout;
if (cut) {
  tp.setTimeout = (ms, value, options) => {
    if (ms !== 60_000) return sleep(ms, value, options);
    if (state !== 'before') return sleep(1, value, options);
    return Promise.race([sleep(ms, value, options), new Promise((end) => waits.add(end))]);
  };
}
syncBuiltinESMExports();
