import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { overlaps, touches, withAllFiles, type Pull } from '../shared/overlap.ts';

const pull = (number: number, files: string[], body = '', headRefName = `claude/pr-${number}`): Pull => ({
  number,
  headRefName,
  body,
  files: files.map((path) => ({ path })),
});

describe('the overlap check in scripts/overlap.ts (D-128)', () => {
  test('a pull request sharing a file with a lower-numbered open one fails with both named', () => {
    const open = [pull(12, ['server/api.ts', 'README.md']), pull(15, ['server/api.ts', 'client/src/app.ts'])];
    assert.deepEqual(overlaps(open[1], open), [{ number: 12, files: ['server/api.ts'] }]);
  });

  test('the lower-numbered pull request is not blocked by the later one', () => {
    const open = [pull(12, ['server/api.ts']), pull(15, ['server/api.ts'])];
    assert.deepEqual(overlaps(open[0], open), []);
  });

  test('After #12 or Stacked on #12 in the body passes it', () => {
    for (const body of ['After #12', 'Stacked on #12, since it uses its type.']) {
      const open = [pull(12, ['server/api.ts']), pull(15, ['server/api.ts'], body)];
      assert.deepEqual(overlaps(open[1], open), []);
    }
  });

  test('naming another pull request does not pass the overlap with #12', () => {
    const open = [pull(12, ['server/api.ts']), pull(13, ['server/db.ts']), pull(15, ['server/api.ts'], 'After #13')];
    assert.equal(overlaps(open[2], open)[0].number, 12);
  });

  test('the roadmap, its finished rows and the decision log never count, and a file beside them does', () => {
    for (const log of ['docs/decisions.md', 'docs/roadmap.md', 'docs/roadmap-done.md']) {
      assert.deepEqual(overlaps(pull(15, [log]), [pull(12, [log])]), [], log);
      assert.deepEqual(overlaps(pull(15, [log, 'server/api.ts']), [pull(12, [log, 'server/api.ts'])]), [{ number: 12, files: ['server/api.ts'] }], log);
    }
  });

  test('a shared rule file passes, since a new source file adds a line to its area\'s list', () => {
    const open = [pull(12, ['.claude/rules/client.md', 'client/src/a.ts']), pull(15, ['.claude/rules/client.md', 'client/src/b.ts'])];
    assert.deepEqual(overlaps(open[1], open), []);
    assert.deepEqual(overlaps(pull(20, [], 'Touches: .claude/rules/'), open), []);
  });

  test('the release pull request never counts, on either side', () => {
    const release = pull(6, ['package.json'], '', 'release-please--branches--main');
    const open = [release, pull(15, ['README.md', 'package.json'])];
    assert.deepEqual(overlaps(open[1], open), []);
    assert.deepEqual(overlaps(pull(20, ['package.json'], '', 'release-please--branches--main'), [pull(12, ['package.json'])]), []);
  });

  test('a draft with no diff yet holds the files of its Touches line', () => {
    const draft = pull(12, [], 'Claims K-12.\n\nTouches: server/api.ts, `client/src/`');
    assert.deepEqual(touches(draft.body ?? ''), ['server/api.ts', 'client/src/']);
    const open = [draft, pull(15, ['server/api.ts', 'client/src/chat.ts'])];
    assert.deepEqual(overlaps(open[1], open), [{ number: 12, files: ['client/src/chat.ts', 'server/api.ts'] }]);
    assert.deepEqual(overlaps(draft, [pull(8, ['server/api.ts']), draft]), [{ number: 8, files: ['server/api.ts'] }]);
  });

  test('once a draft has a diff, its Touches line no longer counts', () => {
    const open = [pull(12, ['README.md'], 'Touches: server/api.ts'), pull(15, ['server/api.ts'])];
    assert.deepEqual(overlaps(open[1], open), []);
  });

  test("a draft that renamed a file holds its old path, and a list of 100 files is read again (K-90)", async () => {
    const many = Array.from({ length: 100 }, (_, i) => `f${i}.ts`);
    const renamed = { ...pull(15, []), files: [{ path: 'server/api/index.ts', changeType: 'RENAMED' }] };
    const open = [pull(12, ['server/api.ts']), renamed, pull(16, many), pull(17, many)];
    const rest: Record<number, string> = { 15: 'server/api/index.ts\nserver/api.ts\n', 16: `${many.join('\n')}\nserver/api.ts\n`, 17: 'unread.ts\n' };
    const read: number[] = [];
    const all = await withAllFiles(open, async (n) => (read.push(n), rest[n]!), 16);
    assert.deepEqual(read.sort(), [15, 16], 'only pull requests up to the one compared are read again');
    assert.deepEqual(all[0], open[0], 'a plain list is kept as it is');
    assert.deepEqual(overlaps(all[1]!, all), [{ number: 12, files: ['server/api.ts'] }], "the rename's old path");
    assert.deepEqual(overlaps(all[2]!, all), [{ number: 12, files: ['server/api.ts'] }, { number: 15, files: ['server/api.ts'] }], 'a file past the 100th');
    assert.deepEqual(overlaps(open[1]!, open), [], 'GraphQL alone misses the old path');
  });

  test('the command warns about a shared file and exits 0 either way', () => {
    const open = JSON.stringify([pull(12, ['a.ts']), pull(15, ['a.ts']), pull(16, ['b.ts'])]);
    const run = (number: string) =>
      spawnSync('node', ['--import', 'tsx', 'scripts/overlap.ts', number], { input: open, encoding: 'utf8' });
    const shared = run('15');
    assert.equal(shared.status, 0);
    assert.match(shared.stderr, /::warning::#15 and the earlier #12 both change a\.ts/);
    assert.equal(run('16').status, 0);
  });

  test("the command counts a renamed file's old path and the files after GraphQL's first 100", () => {
    const many = Array.from({ length: 100 }, (_, i) => `f${i}.ts`);
    const bin = mkdtempSync(path.join(os.tmpdir(), 'webchat-overlap-'));
    writeFileSync(path.join(bin, 'gh'), `#!/bin/sh\ncase "$*" in\n  *pulls/15/*) printf '%s\\n' server/api/index.ts server/api.ts ;;\n  *pulls/16/*) printf '%s\\n' ${many.join(' ')} server/api.ts ;;\nesac\n`, { mode: 0o755 });
    const renamed = { ...pull(15, []), files: [{ path: 'server/api/index.ts', changeType: 'RENAMED' }] };
    const open = JSON.stringify([pull(12, ['server/api.ts']), renamed, pull(16, many)]);
    for (const number of ['15', '16']) {
      const run = spawnSync('node', ['--import', 'tsx', 'scripts/overlap.ts', number], { input: open, encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
      assert.match(run.stderr, new RegExp(`#${number} and the earlier #12 both change server/api\\.ts`));
    }
    rmSync(bin, { recursive: true });
  });
});
