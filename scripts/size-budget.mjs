import fs from 'node:fs';
import path from 'node:path';

const BUDGET_KB = 120;

const dir = path.resolve('dist/client');
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
const files = new Set([...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]));
let total = 0;
for (const file of files) {
  const bytes = fs.statSync(path.join(dir, `${file}.br`)).size;
  total += bytes;
  console.log(`${(bytes / 1024).toFixed(1).padStart(7)} kB  ${file}`);
}
console.log(`${(total / 1024).toFixed(1).padStart(7)} kB  loaded at start, brotli (budget ${BUDGET_KB} kB)`);
if (total > BUDGET_KB * 1024) {
  console.error(`The first visit loads more than ${BUDGET_KB} kB. Load the new code later, or raise the budget in D-181.`);
  process.exit(1);
}
