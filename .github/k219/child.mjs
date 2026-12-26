// Temporary, for K-219. Logs when a stand-in or the MCP server boots, writes and exits.
import { appendFileSync } from 'node:fs';
const say = (line) => { try { appendFileSync(process.env.TRACE_FILE, `${Date.now()} child ${process.pid} ${line}\n`); } catch {} };
const born = Date.now() - Math.round(process.uptime() * 1000);
say(`boot of ${process.argv.slice(1, 3).map((a) => a.split('/').at(-1)).join(' ')}, parent ${process.ppid}, process began ${Date.now() - born} ms ago`);
const { write } = process.stdout;
process.stdout.write = function (chunk, ...rest) { say(`out ${String(chunk).trim().slice(0, 110)}`); return write.call(this, chunk, ...rest); };
process.on('exit', (code) => say(`exit ${code}`));
