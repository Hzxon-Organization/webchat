// Temporary, for K-193: many.mjs <stops> makes the test of the question stop that many turns in one process.
import { readFileSync, writeFileSync } from 'node:fs';
const file = 'test/agentRunner.ts';
const line = '          assert.deepEqual(await turn(ask(), stop, reply)';
const parent = "R-129)', { timeout: 60_000 }, async (t) =>";
const code = readFileSync(file, 'utf8');
if (code.split(line).length !== 2 || code.split(parent).length !== 2) throw new Error('The test changed.');
writeFileSync(file, code.replace(line, line.replace('assert', `for (let i = 1; i <= ${Number(process.argv[2])}; i++) assert`)).replace(parent, parent.replace('60_000', '600_000')));
