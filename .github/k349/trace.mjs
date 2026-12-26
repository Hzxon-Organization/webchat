// Temporary, for K-349. Times the line an agent says when it goes to sleep, and the test's look for it.
// HOLD=<ms> holds that line for so long before it is sent. LOOP=1 lets the window's own loop check in before the test does.
import { appendFileSync } from 'node:fs';
import { AgentClient } from '../../agent/client.ts';

const { send, sync } = AgentClient.prototype;
const hold = Number(process.env.HOLD ?? 0);
const start = performance.now();
const at = () => performance.now() - start;
const run = { took: 'nobody' };
process.on('exit', () => {
  const since = (time) => (time === undefined ? 'never' : (time - run.asked).toFixed(1));
  appendFileSync(process.env.TRACE_FILE, `taken by ${run.took}, line asked 0.0, stored ${since(run.stored)}, looked ${since(run.looked)}, answered ${since(run.answered)}, the first look ${run.saw}${run.failed ? `, send failed: ${run.failed}` : ''}\n`);
});

AgentClient.prototype.send = async function (chat, content, options) {
  if (!content.text?.startsWith('I go to sleep')) return send.call(this, chat, content, options);
  run.asked = at();
  if (hold) await new Promise((resolve) => setTimeout(resolve, hold));
  try {
    const message = await send.call(this, chat, content, options);
    run.stored = at();
    return message;
  } catch (error) {
    run.failed = String(error);
    throw error;
  }
};

AgentClient.prototype.sync = async function () {
  const caller = new Error().stack.includes('agentRunner.ts') ? 'the test' : "the window's own loop";
  const look = this.file.username === 'alice' && run.asked !== undefined && run.looked === undefined;
  if (look) run.looked = at();
  if (process.env.LOOP && caller === 'the test' && this.file.username !== 'alice') for (let i = 0; i < 500 && run.took === 'nobody'; i++) await new Promise((resolve) => setTimeout(resolve, 5));
  const heard = await sync.call(this);
  if (heard.some((m) => m.content?.sleep)) run.took = caller;
  if (look) {
    run.answered = at();
    run.saw = heard.some((m) => m.content?.text?.startsWith('I go to sleep')) ? 'has it' : 'misses it';
  }
  return heard;
};
