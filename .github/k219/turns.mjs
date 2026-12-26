// Temporary, for K-219: the length of each turn in a trace, in ms, with the highest load and the latest beat.
import { readFileSync } from 'node:fs';
const lines = readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean).map((l) => [Number(l.slice(0, 13)), l.slice(14)]);
const starts = lines.filter(([, l]) => l.startsWith('test TURN'));
const end = lines.at(-1)?.[0];
const beats = lines.map(([, l]) => /late (-?\d+) ms, load ([\d.]+)/.exec(l)).filter(Boolean);
console.log(starts.map(([at], i) => (starts[i + 1]?.[0] ?? end) - at).join(' '), `(load up to ${Math.max(0, ...beats.map((b) => +b[2]))}, beat late up to ${Math.max(0, ...beats.map((b) => +b[1]))} ms)`);
