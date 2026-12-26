// Temporary, for K-265: the steps of a trace that took longest, and the longest silences between two steps. gaps.mjs <trace> [how many]
import { readFileSync } from 'node:fs';
const steps = readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean).map((l) => [Number(l.slice(0, 13)), l.slice(14)]);
const beats = steps.map(([, l]) => /late (-?\d+) ms, load ([\d.]+), free (\d+)/.exec(l)).filter(Boolean);
const real = steps.filter(([, l]) => !l.startsWith('beat'));
const most = Number(process.argv[3] ?? 6);
console.log(`  load up to ${Math.max(0, ...beats.map((b) => +b[2]))}, beat late up to ${Math.max(0, ...beats.map((b) => +b[1]))} ms, free memory down to ${Math.min(...beats.map((b) => +b[3]))} MB, ${real.filter(([, l]) => l.startsWith('spawn')).length} processes`);
const gaps = real.slice(1).map(([at, l], i) => [at - real[i][0], `${real[i][1]}  ->  ${l}`]);
for (const [ms, what] of gaps.sort((a, b) => b[0] - a[0]).slice(0, most)) console.log(`  ${String(ms).padStart(6)} ms  ${what.slice(0, 170)}`);
