import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const flags = /^node (.+) test\/\*\.test\.ts$/.exec(JSON.parse(readFileSync('package.json', 'utf8')).scripts.test)![1]!;

// The last test ends while the pipe is full and part of the report still waits in the file's own process.
const FILE = `import { test } from 'node:test';
setInterval(() => {}, 1000);
test('the first test passes', () => {});
test('the last test fails', () => {
  while (!process.stdout.writableLength) process.stdout.write('printed by the test\\n'.repeat(1600));
  throw new Error('no');
});
`;

test('npm test names a file’s last failing test, and ends though the file leaves a timer open (K-175)', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-report-'));
  try {
    const file = path.join(dir, 'last.test.mjs');
    await fs.writeFile(file, FILE);
    // Under NODE_TEST_CONTEXT, node takes the child for a part of this run and runs no file.
    const options = { env: { ...process.env, NODE_TEST_CONTEXT: undefined }, maxBuffer: Infinity, timeout: 10_000 };
    const output = await new Promise<string>((resolve) => execFile(process.execPath, [...flags.split(' '), file], options, (_, stdout) => resolve(stdout)));
    const report = output.replaceAll('printed by the test\n', '');
    assert.match(report, /^✖ the last test fails/m, report);
    assert.match(report, /^ℹ tests 2\n(ℹ.*\n)*ℹ pass 1\nℹ fail 1$/m, report);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('the Electron run in CI passes the flags of npm test (K-175)', () => {
  assert.ok(readFileSync('.github/workflows/ci.yml', 'utf8').includes(`/electron ${flags} $(`));
});
