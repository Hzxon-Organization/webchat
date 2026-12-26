// Temporary, for K-219: where the longest run in a file of traces spent its time. gaps.mjs <all.txt> [ms]
import { readFileSync } from 'node:fs';
const runs = [];
let last = 0;
for (const line of readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean)) {
  const at = Number(line.slice(0, 13));
  if (/ test TURN .* Claude Code $/.test(line) && (!runs.length || runs.at(-1).turns >= 6 || at - last > 5000)) runs.push({ lines: [], turns: 0 });
  last = at;
  if (/ test TURN /.test(line)) runs.at(-1).turns++;
  runs.at(-1)?.lines.push([at, line.slice(14)]);
}
const length = (r) => r.lines.at(-1)[0] - r.lines[0][0];
const slowest = runs.sort((a, b) => length(b) - length(a))[0];
const least = Number(process.argv[3] ?? 300);
console.log(`The longest of ${runs.length} runs took ${length(slowest)} ms. Its gaps of ${least} ms or more:`);
const steps = slowest.lines.filter(([, l]) => !l.startsWith('test beat'));
let sum = 0;
for (let i = 1; i < steps.length; i++) {
  const gap = steps[i][0] - steps[i - 1][0];
  if (gap >= least) (sum += gap), console.log(`${String(gap).padStart(6)} ms  ${steps[i - 1][1].slice(0, 90)}  ->  ${steps[i][1].slice(0, 90)}`);
}
console.log(`${sum} ms in those gaps, over ${steps.length} steps`);
const starts = steps.filter(([, l]) => / (spawn|execFile) #/.test(l)).length;
const boots = steps.map(([, l]) => /process began (\d+) ms ago/.exec(l)?.[1]).filter(Boolean).map(Number);
console.log(`${starts} processes started by the test, ${boots.length} Node boots of ${Math.min(...boots)} to ${Math.max(...boots)} ms`);
