// Temporary, for K-193. Times the two lines of a Stop during a question, and the test's look for them.
// HOLD=<ms> holds the agent's settled line that long before it is sent.
import { appendFileSync } from 'node:fs';
import { AgentClient } from '../../agent/client.ts';

const { send, sync } = AgentClient.prototype;
const hold = Number(process.env.HOLD ?? 0);
const at = () => performance.now();
let stop;
const write = () => {
  const { base, ...times } = stop;
  const said = Object.entries(times).map(([name, value]) => `${name} ${typeof value === 'number' ? (value - base).toFixed(1) : value}`);
  appendFileSync(process.env.TRACE_FILE, `${said.join(', ')}\n`);
  stop = undefined;
};
const finish = () => stop?.saw && (stop['Stopped. stored'] || stop['Stopped. failed']) && write();
process.on('exit', () => stop && write());

AgentClient.prototype.send = async function (chat, content, options) {
  const line = content.permit?.kind === 'settled' ? 'Stopped.' : content.prompt?.kind === 'failed' ? 'I stopped' : undefined;
  if (hold && content.permit?.kind === 'settled') await new Promise((resolve) => setTimeout(resolve, hold));
  if (content.text !== 'Stopped.' && content.text !== 'I stopped, as you asked.') return send.call(this, chat, content, options);
  stop ??= { base: at() };
  const mine = stop;
  mine[`${line} asked`] = at();
  try {
    const message = await send.call(this, chat, content, options);
    mine[`${line} stored`] = at();
    mine[`${line} id`] = `#${message.id}`;
    return message;
  } catch (error) {
    mine[`${line} failed`] = String(error);
    throw error;
  } finally {
    finish();
  }
};

AgentClient.prototype.sync = async function () {
  const mine = this.file.username === 'alice' && stop?.['I stopped stored'] && !stop.looked ? stop : undefined;
  if (mine) mine.looked = at();
  const heard = await sync.call(this);
  if (mine) {
    mine.answered = at();
    mine.saw = heard.map((m) => m.content?.text).filter((text) => /stopped/i.test(text ?? '')).join(' + ') || 'nothing';
    mine['the first look'] = heard.some((m) => m.content?.text === 'Stopped.') ? 'has it' : 'misses it';
    finish();
  }
  return heard;
};
