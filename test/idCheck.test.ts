import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';

const step = /- name: Check that no id is used twice\n +run: \|\n((?: {10}.*\n)+)/.exec(fs.readFileSync('.github/workflows/ci.yml', 'utf8'));

describe('the id step of ci.yml (D-063)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webchat-id-check-'));
  fs.mkdirSync(path.join(dir, 'docs'));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const check = (entries: string[], rows: string[], decisions = ['D-001']) => {
    const write = (name: string, lines: string[]) => fs.writeFileSync(path.join(dir, 'docs', name), lines.join('\n') + '\n');
    write('roadmap.md', entries.map((id) => `### ${id}: Sums are off\n\nStatus: Idea. Found while fixing K-1.\n`));
    write('roadmap-done.md', ['| Work | Where |', '| --- | --- |', ...rows.map((id) => `| ${id}: Sums add up, unlike K-2: | #1 |`)]);
    write('decisions.md', decisions.map((id) => `### ${id}: Add up the sums\n\nStatus: Accepted in #1.\n`));
    // GitHub runs a step that names no shell with `bash -e`.
    const run = spawnSync('bash', ['-e', '-c', step![1]!], { cwd: dir, encoding: 'utf8' });
    return { status: run.status, output: run.stdout + run.stderr };
  };

  test('passes when every id is used once', () => {
    assert.deepEqual(check(['K-2', 'K-12', 'R-001'], ['K-1', 'Q-1', 'R-002']), { status: 0, output: '' });
  });

  test('fails for a row out of order, by letter and then number (D-237)', () => {
    assert.equal(check([], ['K-2', 'K-12', 'R-1']).status, 0);
    for (const rows of [['K-12', 'K-2'], ['R-1', 'K-2']]) assert.match(check([], rows).output, /^::error .*A row goes where its id sorts/m);
  });

  test('fails for an id that is both an entry and a row (K-199)', () => {
    const { status, output } = check(['K-2', 'K-172'], ['K-1', 'K-172']);
    assert.equal(status, 1);
    assert.match(output, /^::error .*: K-172$/m);
  });

  test('fails for an id that two rows share (K-199)', () => {
    const { status, output } = check(['K-2'], ['K-1', 'R-005', 'R-005']);
    assert.equal(status, 1);
    assert.match(output, /^::error .*: R-005$/m);
  });

  test('fails for an id that two headings of one file share', () => {
    const { status, output } = check(['K-2', 'K-2'], ['K-1'], ['D-001', 'D-001']);
    assert.equal(status, 1);
    assert.match(output, /^::error .*: D-001$/m);
    assert.match(output, /^::error .*: K-2$/m);
  });
});
