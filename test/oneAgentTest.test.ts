import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { test } from 'node:test';

test('one agent test runs alone by its name', { timeout: 60_000 }, async () => {
  const name = 'stops a run when its owner cancels it, and for nobody else';
  const args = ['--test', '--test-force-exit', '--test-reporter=tap', '--import', 'tsx', '--test-name-pattern', name, 'test/agent.test.ts'];
  // Under NODE_TEST_CONTEXT, node takes the child for a part of this run and runs no file.
  const env = { ...process.env, NODE_TEST_CONTEXT: undefined };
  const output = await new Promise<string>((resolve) => execFile(process.execPath, args, { env }, (_, stdout) => resolve(stdout)));
  // A name that matches nothing also counts as one pass, so the test's own line must be there.
  assert.match(output, new RegExp(`^ +ok 1 - ${name}`, 'm'), output);
  assert.match(output, /^# tests 1\n(#.*\n)*# pass 1$/m, output);
});
