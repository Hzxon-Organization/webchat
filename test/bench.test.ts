import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { promisify } from 'node:util';
import { LocalBench, NO_OLD_VERSION, PrerequisitesMissing } from '../agent/bench.ts';
import { Lab } from '../agent/browser.ts';
import type { Harness } from '../agent/harness.ts';
import { Quiet } from '../agent/runner.ts';
import { messageOf } from '../agent/runs.ts';
import { LIMITS } from '../shared/types.ts';
import { setEnv } from './agentHelpers.ts';

const sh = promisify(execFile);

describe('the bench', () => {
  let root: string;
  let source: string;
  const bench = new LocalBench([]);
  const git = (dir: string, ...args: string[]) => sh('git', ['-C', dir, ...args]).then((r) => r.stdout.trim());
  const identity = ['GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL'];
  const was = identity.map((name) => process.env[name]);
  const commit = async (file: string, text: string, message: string) => {
    await fs.writeFile(path.join(source, file), text);
    await git(source, 'add', file);
    await git(source, 'commit', '-q', '-m', message);
    return git(source, 'rev-parse', 'HEAD');
  };

  before(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-bench-')));
    identity.forEach((name) => (process.env[name] = name.endsWith('NAME') ? 'Alice' : 'alice@example.com'));
    source = path.join(root, 'source');
    await sh('git', ['init', '-q', '-b', 'main', source]);
    await commit('README.md', '# App\n', 'Start');
  });
  after(async () => {
    identity.forEach((name, i) => (was[i] === undefined ? delete process.env[name] : (process.env[name] = was[i])));
    await fs.rm(root, { recursive: true, force: true });
  });

  async function base(name: string, ...exclude: string[]) {
    const file = path.join(root, `${name}.bundle`);
    await git(source, 'update-ref', 'refs/remotes/origin/main', 'main');
    await git(source, 'bundle', 'create', '-q', file, 'refs/remotes/origin/main', ...exclude);
    return file;
  }

  test('makes a checkout from a bundle, and takes the next one into it, or says it lacks what that builds on', async () => {
    const first = await git(source, 'rev-parse', 'main');
    const dir = path.join(root, 'checkout');
    await bench.clone(dir, 'acme/app', await base('first'), 'origin/main');
    assert.equal(await git(dir, 'config', '--get', 'remote.origin.url'), 'https://github.com/acme/app.git');
    assert.equal(await git(dir, 'rev-parse', 'HEAD'), first);
    assert.equal(await git(dir, 'rev-parse', '--abbrev-ref', '@{upstream}'), 'origin/main');
    assert.deepEqual((await bench.checkout(dir)), { exists: true, repo: 'acme/app' });

    const second = await commit('two.txt', 'two\n', 'Two');
    await bench.take(dir, await base('second', `^${first}`), 'origin/main');
    assert.equal(await git(dir, 'rev-parse', 'origin/main'), second);
    assert.equal(await git(dir, 'rev-parse', 'HEAD'), first, 'the owner\'s own branch stays where it is');

    const third = await commit('three.txt', 'three\n', 'Three');
    const elsewhere = path.join(root, 'elsewhere');
    await sh('git', ['init', '-q', elsewhere]);
    await assert.rejects(bench.take(elsewhere, await base('third', `^${second}`), 'origin/main'), PrerequisitesMissing);
    await bench.take(elsewhere, await base('whole'), 'origin/main');
    assert.equal(await git(elsewhere, 'rev-parse', 'origin/main'), third);
    assert.deepEqual(await bench.checkout(path.join(root, 'nothing')), { exists: false, repo: null });
  });

  test('makes the folder of a clone itself, and removes only that one when the clone fails (K-143)', async () => {
    for (const file of ['README.md', 'notes.txt']) {
      const dir = path.join(root, `mine-${file}`);
      await fs.mkdir(dir);
      await fs.writeFile(path.join(dir, file), 'mine\n');
      await assert.rejects(bench.clone(dir, 'acme/app', await base('mine'), 'origin/main'));
      assert.deepEqual(await fs.readdir(dir), [file]);
    }
    const dir = path.join(root, 'new', 'app');
    await assert.rejects(bench.clone(dir, 'acme/app', path.join(root, 'no.bundle'), 'origin/main'));
    assert.deepEqual(await fs.readdir(path.dirname(dir)), []);
  });

  test('reads what an own session changes: its branch since the default one, and what is not committed (R-074)', async () => {
    const dir = path.join(root, 'own');
    await bench.clone(dir, 'acme/app', await base('own'), 'origin/main');
    await git(dir, 'checkout', '-q', '-b', 'sums');
    await fs.writeFile(path.join(dir, 'sum.js'), 'sum\n');
    await git(dir, 'add', 'sum.js');
    await git(dir, 'commit', '-q', '-m', 'Sums');
    await fs.mkdir(path.join(dir, 'lib'));
    await fs.writeFile(path.join(dir, 'lib', 'new.js'), 'new\n');
    await fs.writeFile(path.join(dir, 'README.md'), '# Changed\n');
    const { branch, files } = await bench.changes(dir);
    assert.deepEqual([branch, files.sort()], ['sums', ['README.md', 'lib/new.js', 'sum.js']]);
  });

  test('names at most as many changed files as the keyholder keeps, so a huge folder fits in one line (K-456)', async () => {
    const dir = path.join(root, 'huge');
    await bench.clone(dir, 'acme/app', await base('huge'), 'origin/main');
    await fs.mkdir(path.join(dir, 'data'));
    await Promise.all(Array.from({ length: LIMITS.changedPaths + 200 }, (_, i) => fs.writeFile(path.join(dir, 'data', `${i}`), '')));
    const { branch, files } = await bench.changes(dir);
    assert.deepEqual([branch, files.length], ['main', LIMITS.changedPaths]);
  });

  test('commits what a harness that cannot commit left, by name, and nothing when it left none', async () => {
    const dir = path.join(root, 'work');
    await bench.clone(dir, 'acme/app', await base('work'), 'origin/main');
    const tip = await git(dir, 'rev-parse', 'origin/main');
    const runner = new LocalBench([], undefined, path.join(root, 'runner'));
    const { branch, worktree } = await runner.prepare({ dir, slug: 'k-7-sums', taken: [], tip });
    assert.equal(branch, 'agent/k-7-sums');
    assert.ok(worktree.startsWith(path.join(root, 'worktrees') + path.sep));
    const empty = await bench.commit({ worktree, message: 'chore: Claim K-7', allowEmpty: true });
    assert.equal(await bench.commit({ worktree, message: 'Nothing', leftovers: true }), empty, 'no leftovers, no commit');

    await fs.writeFile(path.join(worktree, 'README.md'), '# Changed\n');
    await fs.writeFile(path.join(worktree, 'new.txt'), 'new\n');
    await fs.mkdir(path.join(worktree, 'src'));
    await fs.writeFile(path.join(worktree, 'src', 'a b.js'), 'x\n');
    await fs.rm(path.join(worktree, 'two.txt'));
    const head = await bench.commit({ worktree, message: 'Fix sums', leftovers: true });
    assert.notEqual(head, empty);
    assert.equal(await git(worktree, 'log', '-1', '--format=%s'), 'Fix sums');
    assert.deepEqual((await git(worktree, 'show', '--name-status', '--format=', 'HEAD')).split('\n').sort(), ['A\tnew.txt', 'A\tsrc/a b.js', 'D\ttwo.txt', 'M\tREADME.md'].sort());
    assert.equal(await git(worktree, 'status', '--porcelain'), '');

    // Windows allows no colon in a file name.
    const odd = [...(process.platform === 'win32' ? [] : [':!not.txt', ':notes.txt']), '[a].txt'];
    for (const name of odd) await fs.writeFile(path.join(worktree, name), 'x\n');
    const named = await bench.commit({ worktree, message: 'Odd names', leftovers: true });
    assert.deepEqual([(await git(worktree, 'show', '--name-only', '--format=', named)).split('\n'), await git(worktree, 'status', '--porcelain')], [odd, ''], 'a name that git reads as a pattern is a name (K-490)');
    await git(worktree, 'reset', '-q', '--hard', head);

    const file = path.join(root, 'work-out.bundle');
    assert.equal(await bench.bundle({ worktree, branch, since: head, file }), undefined, 'nothing new since the head');
    const made = await bench.bundle({ worktree, branch, since: tip, file });
    assert.equal(made?.head, head);
    assert.equal((await git(dir, 'bundle', 'list-heads', file)).split('\n').map((l) => l.split(' ')[1]).join(), `refs/heads/${branch}`);
    await assert.rejects(bench.bundle({ worktree, branch: 'agent/other', since: tip, file }), /not on agent\/other/);
    assert.equal(await runner.prepare({ dir, slug: 'k-7-sums', taken: ['agent/k-7-sums-2'], tip }).then((p) => p.branch), 'agent/k-7-sums-3', 'a name here or taken elsewhere is skipped');
  });

  test("leaves nothing in its owner's folder when a worktree cannot be made (K-526)", async () => {
    const dir = path.join(root, 'unfilled');
    await bench.clone(dir, 'acme/app', await base('unfilled'), 'origin/main');
    await fs.writeFile(path.join(dir, '.gitattributes'), '*.bin filter=away\n');
    await fs.writeFile(path.join(dir, 'pic.bin'), 'picture\n');
    await git(dir, 'add', '.');
    await git(dir, 'commit', '-q', '-m', 'Add a picture');
    await git(dir, 'config', 'filter.away.smudge', 'echo the picture is out of reach >&2; exit 1 #');
    await git(dir, 'config', 'filter.away.required', 'true');
    const runner = new LocalBench([], undefined, path.join(root, 'unfilled-runner', 'data'));
    const tip = await git(dir, 'rev-parse', 'HEAD');
    for (let round = 0; round < 2; round++) {
      await assert.rejects(runner.prepare({ dir, slug: 'sums', taken: [], tip }), (error: Error) => messageOf(error).startsWith('the picture is out of reach'));
    }
    assert.equal(await git(dir, 'branch', '--list', '--format=%(refname:short)'), 'main');
    assert.equal((await git(dir, 'worktree', 'list')).split('\n').length, 1);
    assert.deepEqual(await fs.readdir(path.join(root, 'unfilled-runner', 'worktrees')), []);
  });

  test("gives a chat a worktree beside its owner's folder, reads what changed there, and puts a deleted one back (R-28)", async () => {
    const dir = path.join(root, 'chat');
    await bench.clone(dir, 'acme/app', await base('chat'), 'origin/main');
    const tip = await git(dir, 'rev-parse', 'origin/main');
    const { branch, worktree } = await new LocalBench([], undefined, path.join(root, 'chat-runner')).prepare({ dir, slug: 'fix-the-sums', taken: [], tip });
    await fs.writeFile(path.join(worktree, 'README.md'), '# Mine\n');
    const head = await bench.commit({ worktree, message: 'Sums', leftovers: true });
    await fs.writeFile(path.join(worktree, 'notes.txt'), 'notes\n');
    const link = await fs.readFile(path.join(worktree, '.git'), 'utf8');
    await fs.writeFile(path.join(worktree, '.git'), `gitdir: ${path.join(root, 'elsewhere', '.git')}\n`);
    const changed = await bench.changes(worktree);
    assert.deepEqual([changed.branch, changed.files.sort()], [branch, ['README.md', 'notes.txt']], 'read without the .git file, which the model can rewrite');
    await fs.writeFile(path.join(worktree, '.git'), link);
    assert.deepEqual([await git(dir, 'symbolic-ref', '--short', 'HEAD'), await git(dir, 'status', '--porcelain'), (await bench.changes(dir)).files], ['main', '', []], "the owner's folder stays as it was");

    await fs.rm(worktree, { recursive: true });
    await bench.reopen({ dir, worktree, branch });
    assert.deepEqual([await git(worktree, 'symbolic-ref', '--short', 'HEAD'), await git(worktree, 'rev-parse', 'HEAD')], [branch, head], 'back at the same path, on its branch');

    const moved = path.join(root, 'chat-moved');
    await fs.rename(dir, moved);
    await assert.rejects(git(worktree, 'rev-parse', 'HEAD'));
    await bench.reopen({ dir: moved, worktree, branch });
    assert.deepEqual([await git(worktree, 'rev-parse', 'HEAD'), await fs.readFile(`${worktree}.checkout`, 'utf8')], [head, moved], "the copy goes on after its owner's folder moved (K-469)");
  });

  test('commits no file that a merge left with conflict marks, and takes one that is resolved but not added (K-507)', async () => {
    const dir = path.join(root, 'conflict');
    const put = async (where: string, text: string, message: string) => {
      await fs.writeFile(path.join(where, 'sum.js'), text);
      await git(where, 'add', '.');
      await git(where, 'commit', '-qm', message);
    };
    await sh('git', ['init', '-q', '-b', 'main', dir]);
    await put(dir, 'a\n', 'Start');
    const bench = new LocalBench([], undefined, path.join(root, 'conflict-runner'));
    const { worktree } = await bench.prepare({ dir, slug: 'conflict', taken: [], tip: 'main' });
    await put(worktree, 'mine\n', 'Mine');
    await put(dir, 'theirs\n', 'Theirs');
    await assert.rejects(git(worktree, 'merge', '-q', 'main'));
    await assert.rejects(bench.commit({ worktree, message: 'Merge', leftovers: true }), { message: 'The work still has merge conflicts in sum.js.' });
    await fs.writeFile(path.join(worktree, 'sum.js'), 'both\n');
    await bench.commit({ worktree, message: 'Merge', leftovers: true });
    assert.equal(await git(worktree, 'show', 'HEAD:sum.js'), 'both');
  });

  describe("a fork's copy, made from the first chat's (R-39)", () => {
    const start = async (name: string) => {
      const dir = path.join(root, name);
      await bench.clone(dir, 'acme/app', await base(name), 'origin/main');
      const tip = await git(dir, 'rev-parse', 'origin/main');
      const runner = new LocalBench([], undefined, path.join(root, `${name}-runner`));
      const first = await runner.prepare({ dir, slug: 'one', taken: [], tip });
      return { dir, first, fork: () => runner.prepare({ dir, slug: 'two', taken: [], tip, like: first }), copies: () => fs.readdir(path.dirname(first.worktree)).then((names) => names.sort()) };
    };

    test('holds what the first copy holds now, whatever its state in Git', async () => {
      const { dir, first, fork } = await start('states');
      const write = (file: string, text: string) => fs.writeFile(path.join(first.worktree, file), text);
      await git(first.worktree, 'checkout', '-q', '-b', 'theirs');
      await git(first.worktree, 'rm', '-q', 'README.md');
      await git(first.worktree, 'commit', '-q', '-m', 'Remove');
      await git(first.worktree, 'checkout', '-q', first.branch);
      await write('README.md', '# Mine\n');
      await write('folder', 'a file\n');
      await write('.gitignore', '*.env\n');
      await git(first.worktree, 'add', '.');
      await git(first.worktree, 'commit', '-q', '-m', 'Mine');
      await assert.rejects(git(first.worktree, 'merge', 'theirs'));
      await fs.rm(path.join(first.worktree, 'folder'));
      await fs.mkdir(path.join(first.worktree, 'folder'));
      await write('folder/new.txt', 'new\n');
      await write('folder/keys.env', 'left out\n');
      assert.match(await git(first.worktree, 'status', '--porcelain'), /^UD README\.md$/m);
      const { worktree, alike } = await fork();
      assert.equal(alike, true);
      assert.equal(await git(worktree, 'rev-parse', 'HEAD'), await git(first.worktree, 'rev-parse', 'HEAD'));
      assert.equal(await fs.readFile(path.join(worktree, 'README.md'), 'utf8'), '# Mine\n', 'a file that the merge left there');
      assert.deepEqual(await fs.readdir(path.join(worktree, 'folder')), ['new.txt'], 'and no file that Git ignores');
      assert.equal(await git(dir, 'status', '--porcelain'), '');
    });

    test('is made while the first chat goes on writing, deleting and committing', async () => {
      const { first, fork } = await start('busy');
      let done = false;
      const working = (async () => {
        for (let n = 0; !done; n++) {
          await fs.writeFile(path.join(first.worktree, `file-${n}.txt`), `${n}\n`);
          await fs.rm(path.join(first.worktree, `file-${n - 2}.txt`), { force: true });
          if (n % 20 === 10) await git(first.worktree, 'add', '.').then(() => git(first.worktree, 'commit', '-q', '-m', `${n}`));
        }
      })();
      try {
        for (let i = 0; i < 5; i++) assert.equal((await fork()).branch, `agent/two${i ? `-${i + 1}` : ''}`);
      } finally {
        done = true;
        await working;
      }
    });

    test('is made whole from more untracked files than a megabyte of names', async () => {
      const { first, fork } = await start('long-names');
      const folder = path.join(first.worktree, 'a'.repeat(200), 'b'.repeat(200));
      await fs.mkdir(folder, { recursive: true });
      for (let i = 0; i < 2700; i += 300) await Promise.all(Array.from({ length: 300 }, (_, n) => fs.writeFile(path.join(folder, `${i + n}-${'c'.repeat(20)}`), '')));
      const { worktree } = await fork();
      assert.equal((await fs.readdir(path.join(worktree, 'a'.repeat(200), 'b'.repeat(200)))).length, 2700);
    });

    test('says which file it could not read, and leaves nothing behind', async () => {
      const { dir, first, fork, copies } = await start('unread');
      const secret = path.join(first.worktree, 'secret.txt');
      await fs.writeFile(secret, 'secret\n', { mode: 0 });
      const before = await copies();
      await assert.rejects(fork(), { message: 'I could not read `secret.txt` in the copy that the chat you forked works in, so I made no copy of it.' });
      assert.deepEqual([await copies(), await git(dir, 'branch', '--list', 'agent/two*')], [before, '']);
      await fs.chmod(secret, 0o600);
      assert.equal((await fork()).branch, 'agent/two');
    });

    test('holds a folder that became a link as that link, and nothing from where it leads (K-491)', { skip: process.platform === 'win32' }, async () => {
      const { first, fork } = await start('linked');
      await fs.mkdir(path.join(first.worktree, 'd'));
      await fs.writeFile(path.join(first.worktree, 'd', 'x'), 'x\n');
      await bench.commit({ worktree: first.worktree, message: 'A folder', leftovers: true });
      const elsewhere = path.join(root, 'linked-elsewhere');
      await fs.mkdir(elsewhere);
      await fs.writeFile(path.join(elsewhere, 'x'), 'private\n');
      await fs.rm(path.join(first.worktree, 'd'), { recursive: true });
      await fs.symlink(elsewhere, path.join(first.worktree, 'd'));
      const { worktree } = await fork();
      assert.equal(await fs.readlink(path.join(worktree, 'd')), elsewhere);
      assert.equal(await git(worktree, 'status', '--porcelain'), await git(first.worktree, 'status', '--porcelain'));
    });

    test("starts from the first chat's branch once its folder is gone, and from the default branch once both are", async () => {
      const { dir, first, fork } = await start('gone');
      await fs.writeFile(path.join(first.worktree, 'kept.txt'), 'kept\n');
      const head = await bench.commit({ worktree: first.worktree, message: 'Keep', leftovers: true });
      await git(dir, 'worktree', 'remove', first.worktree);
      const second = await fork();
      assert.deepEqual([second.alike, await git(second.worktree, 'rev-parse', 'HEAD')], [true, head]);
      await git(dir, 'branch', '-q', '-D', first.branch);
      const third = await fork();
      assert.deepEqual([third.alike, await git(third.worktree, 'rev-parse', 'HEAD')], [undefined, await git(dir, 'rev-parse', 'origin/main')]);
    });
  });

  test('when a chat ends, removes a clean worktree and a branch with no commit, and keeps work that is not committed, not tracked or committed (R-28)', async () => {
    const dir = path.join(root, 'ends');
    await bench.clone(dir, 'acme/app', await base('ends'), 'origin/main');
    const tip = await git(dir, 'rev-parse', 'origin/main');
    const runner = new LocalBench([], undefined, path.join(root, 'ends-runner'));
    const start = async (slug: string) => ({ ...(await runner.prepare({ dir, slug, taken: [], tip })), tip });
    const there = (file: string) => fs.access(file).then(() => true, () => false);

    const clean = await start('clean');
    assert.equal(await bench.retire(clean), undefined);
    assert.deepEqual([await there(clean.worktree), await there(`${clean.worktree}.checkout`), await git(dir, 'branch', '--list', 'agent/*')], [false, false, '']);

    const [edited, added, committed] = [await start('edited'), await start('added'), await start('committed')];
    await fs.writeFile(path.join(edited.worktree, 'README.md'), '# Edited\n');
    await fs.writeFile(path.join(added.worktree, 'new.txt'), 'new\n');
    await fs.writeFile(path.join(committed.worktree, 'kept.txt'), 'kept\n');
    await bench.commit({ worktree: committed.worktree, message: 'Keep', leftovers: true });
    assert.deepEqual([await bench.retire(edited), await bench.retire(added), await bench.retire(committed)], ['worktree', 'worktree', 'branch']);
    assert.equal(await fs.readFile(path.join(edited.worktree, 'README.md'), 'utf8'), '# Edited\n');
    assert.equal(await fs.readFile(path.join(added.worktree, 'new.txt'), 'utf8'), 'new\n');
    assert.deepEqual([await there(committed.worktree), await git(dir, 'show', `${committed.branch}:kept.txt`)], [false, 'kept'], 'a commit stays on its branch');
    assert.deepEqual((await git(dir, 'branch', '--format=%(refname:short)')).split('\n').sort(), ['agent/added', 'agent/committed', 'agent/edited', 'main']);
    assert.deepEqual([await git(dir, 'symbolic-ref', '--short', 'HEAD'), await git(dir, 'status', '--porcelain')], ['main', ''], "the owner's folder stays as it was");
  });

  test("when a chat ends, keeps a copy that left the chat's branch, with the commits made there (R-28)", async () => {
    const dir = path.join(root, 'left');
    await bench.clone(dir, 'acme/app', await base('left'), 'origin/main');
    const tip = await git(dir, 'rev-parse', 'origin/main');
    const runner = new LocalBench([], undefined, path.join(root, 'left-runner'));
    const leaves = { detached: ['checkout', '-q', '--detach'], switched: ['switch', '-q', '-c', 'feat/sums'], renamed: ['branch', '-m', 'mine'] };
    for (const [slug, leave] of Object.entries(leaves)) {
      const place = { ...(await runner.prepare({ dir, slug, taken: [], tip })), tip };
      await git(place.worktree, ...leave);
      await fs.writeFile(path.join(place.worktree, 'kept.txt'), 'kept\n');
      const head = await bench.commit({ worktree: place.worktree, message: 'Keep', leftovers: true });
      assert.equal(await bench.retire(place), 'worktree', slug);
      assert.equal(await git(place.worktree, 'rev-parse', 'HEAD'), head, `${slug}: its commit is still in the copy`);
    }
  });

  test('gives two chats that start at once with the same first words a branch and a folder each (R-28)', async () => {
    const dir = path.join(root, 'same');
    await bench.clone(dir, 'acme/app', await base('same'), 'origin/main');
    const tip = await git(dir, 'rev-parse', 'origin/main');
    const runner = new LocalBench([], undefined, path.join(root, 'same-runner'));
    const made = await Promise.all([1, 2].map(() => runner.prepare({ dir, slug: 'same', taken: [], tip })));
    assert.deepEqual(made.map((m) => m.branch).sort(), ['agent/same', 'agent/same-2']);
    assert.notEqual(made[0]!.worktree, made[1]!.worktree);
  });

  test('a submodule that the agent made runs none of its programs when its chat is forked, published or ended (K-521)', async () => {
    const dir = path.join(root, 'planted');
    await bench.clone(dir, 'acme/app', await base('planted'), 'origin/main');
    const tip = await git(dir, 'rev-parse', 'origin/main');
    const runner = new LocalBench([], undefined, path.join(root, 'planted-runner'), path.join(root, 'planted-worktrees'));
    const { branch, worktree } = await runner.prepare({ dir, slug: 'planted', taken: [], tip });
    const [ran, tool, sub] = [path.join(root, 'planted-ran'), path.join(root, 'planted-tool.sh'), path.join(worktree, 'sub')];
    await fs.writeFile(tool, `#!/bin/sh\necho ran >> '${ran}'\ncat\n`, { mode: 0o755 });
    await sh('git', ['init', '-q', sub]);
    await fs.writeFile(path.join(sub, '.gitattributes'), '* filter=planted\n');
    await fs.writeFile(path.join(sub, 'in.txt'), 'in\n');
    await git(sub, 'add', '.');
    await git(sub, 'commit', '-q', '-m', 'In');
    await git(sub, 'config', 'filter.planted.clean', tool);
    await fs.writeFile(path.join(worktree, '.gitmodules'), '[submodule "sub"]\n\tpath = sub\n\turl = https://example.com/sub.git\n\tignore = none\n');
    await git(worktree, '-c', 'advice.addEmbeddedRepo=false', 'add', '.');
    // Git asks a clean filter about a file only when its size is the same and its date is not.
    const quiet = async <T>(what: string, look: () => Promise<T>) => {
      await fs.utimes(path.join(sub, 'in.txt'), new Date(), new Date(Date.now() + 5_000));
      await fs.rm(ran, { force: true });
      const result = await look();
      assert.equal(await fs.readFile(ran, 'utf8').catch(() => ''), '', what);
      return result;
    };
    await fs.utimes(path.join(sub, 'in.txt'), new Date(), new Date(Date.now() + 9_000));
    await git(worktree, 'status');
    assert.match(await fs.readFile(ran, 'utf8'), /ran/, 'a plain git status runs it');

    await quiet('a fork', () => runner.prepare({ dir, slug: 'fork', taken: [], tip, like: { worktree, branch } }));
    await quiet('the end of a chat with changes', async () => assert.equal(await runner.retire({ worktree, branch, tip }), 'worktree'));
    await quiet('a publish', () => runner.commit({ worktree, message: 'All', leftovers: true }));
    await quiet('a reopened copy', async () => runner.reopen({ dir, worktree, branch, to: await git(dir, 'commit-tree', `${branch}^{tree}`, '-p', branch, '-m', 'Next') }));
    await quiet('the end of a clean chat', () => assert.rejects(runner.retire({ worktree, branch, tip }), /sub is a submodule/));
    assert.equal(await fs.readFile(path.join(sub, 'in.txt'), 'utf8'), 'in\n', 'its copy stays');
  });

  test('a publish holds the commit a submodule moved to, a fork keeps its folder, and a repository of its own inside the copy stops it (K-521)', async () => {
    const [app, dir] = [path.join(root, 'with-sub-source'), path.join(root, 'with-sub')];
    await sh('git', ['init', '-q', '-b', 'main', app]);
    await git(app, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', source, 'sub');
    await git(app, 'commit', '-q', '-m', 'Sub');
    const bundled = async (name: string) => {
      await git(app, 'update-ref', 'refs/remotes/origin/main', 'main');
      await git(app, 'bundle', 'create', '-q', path.join(root, name), 'refs/remotes/origin/main');
      return path.join(root, name);
    };
    await bench.clone(dir, 'acme/app', await bundled('with-sub.bundle'), 'origin/main');
    const tip = await git(dir, 'rev-parse', 'origin/main');
    const runner = new LocalBench([], undefined, path.join(root, 'sub-runner'), path.join(root, 'sub-worktrees'));
    const { branch, worktree } = await runner.prepare({ dir, slug: 'sub', taken: [], tip });
    const sub = path.join(worktree, 'sub');
    await git(worktree, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'update', '--init');
    await git(sub, 'commit', '-q', '--allow-empty', '-m', 'Moved');

    const fork = await runner.prepare({ dir, slug: 'sub-fork', taken: [], tip, like: { worktree, branch } });
    assert.equal(await git(fork.worktree, 'status', '--porcelain'), '', 'the fork has not deleted the submodule');

    const head = await runner.commit({ worktree, message: 'Move sub', leftovers: true });
    assert.equal(await git(dir, 'rev-parse', `${head}:sub`), await git(sub, 'rev-parse', 'HEAD'));
    assert.deepEqual((await runner.changeList(worktree, 'ask'))!.files, [{ path: 'sub', added: 1, removed: 1 }], 'as the list of changes says');

    await sh('git', ['clone', '-q', source, path.join(worktree, 'template')]);
    await assert.rejects(runner.commit({ worktree, message: 'Template', leftovers: true }), /`template\/` is a Git repository of its own/);
    assert.equal(await git(worktree, 'rev-parse', 'HEAD'), head);

    await git(dir, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'update', '--init');
    await git(path.join(dir, 'sub'), 'remote', 'set-url', 'origin', path.join(root, 'nowhere'));
    await git(path.join(app, 'sub'), 'commit', '-q', '--allow-empty', '-m', 'Unreachable');
    await git(app, 'commit', '-q', '-a', '-m', 'Next');
    await bench.take(dir, await bundled('with-sub-next.bundle'), 'origin/main');
    assert.equal(await git(dir, 'rev-parse', 'origin/main'), await git(app, 'rev-parse', 'main'), 'new code arrives though the server of a submodule does not answer');
  });

  test('the rulebook refuses what it can alone, here where the owner\'s paths are, and leaves the rest to the permit', async () => {
    const work = path.join(root, 'rules-work');
    const keys = path.join(root, 'rules-keys');
    await fs.mkdir(work);
    await fs.mkdir(keys);
    const asked: string[] = [];
    const harness = {
      name: 'Fake',
      turn: async (turn: Parameters<Harness['turn']>[0]) => {
        const actions = [
          { tool: 'Read', kind: 'read' as const, paths: ['/elsewhere/notes.txt'], detail: 'Read /elsewhere/notes.txt' },
          { tool: 'Bash', kind: 'execute' as const, paths: [path.join(keys, 'account.json')], detail: 'cat account.json' },
          { tool: 'Read', kind: 'read' as const, paths: [path.join(work, 'a.js')], detail: 'Read a.js' },
        ];
        return Promise.all(actions.map((action) => turn.ask!(action)));
      },
      offers: () => ({ knobs: [] }),
      apply: async () => undefined,
    } as unknown as Harness;
    const bench = new LocalBench([harness], undefined, keys);
    const { answer } = await bench.turn(
      { harness: 'Fake', cwd: work, session: 's', resume: false, message: '', schema: {}, schemas: [], setup: { claudeMd: false, skills: [], noAttribution: false } },
      { signal: new AbortController().signal, permit: () => ({ ask: async (action) => (asked.push(action.detail), { allow: true }), quiet: new Quiet(), done: () => undefined }) },
    );
    const replies = answer as Array<{ allow: boolean; message?: string }>;
    assert.deepEqual(replies.map((r) => r.allow), [false, false, true]);
    assert.match(replies[0]!.message!, /outside the working folder/);
    assert.match(replies[1]!.message!, /secrets/);
    assert.deepEqual(asked, ['Read a.js'], 'only what the rulebook would allow reaches the permit');
  });

  test('a command of a harness whose shell cannot leave its sandbox passes without the owner', async () => {
    const work = path.join(root, 'held-work');
    const keys = path.join(root, 'held-keys');
    await fs.mkdir(work);
    await fs.mkdir(keys);
    const run = async (sandboxed?: () => Promise<boolean>) => {
      const asked: string[] = [];
      const harness = {
        name: 'Fake',
        sandboxed,
        turn: async (turn: Parameters<Harness['turn']>[0]) =>
          Promise.all([
            { tool: 'Bash', kind: 'execute' as const, paths: [], detail: 'PORT=3001 npm test' },
            { tool: 'Bash', kind: 'execute' as const, paths: [path.join(keys, 'account.json')], detail: 'cat account.json' },
            { tool: 'Read', kind: 'read' as const, paths: [path.join(work, 'a.js')], detail: 'Read a.js' },
          ].map((action) => turn.ask!(action))),
        offers: () => ({ knobs: [] }),
        apply: async () => undefined,
      } as unknown as Harness;
      const { answer } = await new LocalBench([harness], undefined, keys).turn(
        { harness: 'Fake', cwd: work, session: 's', resume: false, message: '', schema: {}, schemas: [], setup: { claudeMd: false, skills: [], noAttribution: false } },
        { signal: new AbortController().signal, permit: () => ({ ask: async (action) => (asked.push(action.detail), { allow: true }), quiet: new Quiet(), done: () => undefined }) },
      );
      return { allowed: (answer as Array<{ allow: boolean }>).map((r) => r.allow), asked };
    };
    assert.deepEqual(await run(async () => true), { allowed: [true, false, true], asked: ['Read a.js'] }, 'the command passes, and one that names a secret is still refused');
    assert.deepEqual((await run(async () => false)).asked, ['PORT=3001 npm test', 'Read a.js']);
    assert.deepEqual((await run()).asked, ['PORT=3001 npm test', 'Read a.js'], 'a harness that does not say so keeps asking');
  });

  test('moves a scratch copy without obeying what the model wrote in its .git', async () => {
    await commit('gone.txt', 'gone\n', 'Add gone');
    const dir = path.join(root, 'asked');
    await bench.clone(dir, 'acme/app', await base('asked'), 'origin/main');
    const was = await git(dir, 'rev-parse', 'origin/main');
    const { scratch, fetched } = await bench.scratch({ dir, base: 'origin/main', tip: was });
    const ran = path.join(root, 'filter-ran');
    await fs.appendFile(path.join(scratch, '.git', 'config'), `[filter "x"]\n\tsmudge = touch '${ran}'; cat\n`);
    await fs.mkdir(path.join(scratch, '.git', 'info'), { recursive: true });
    await fs.writeFile(path.join(scratch, '.git', 'info', 'attributes'), '* filter=x\n');
    await git(source, 'rm', '-q', 'gone.txt');
    const now = await commit('moved.txt', 'moved\n', 'Move');
    await bench.take(dir, await base('asked-next', `^${was}`), 'origin/main');
    assert.deepEqual(await bench.scratch({ scratch, dir, base: 'origin/main', tip: now, fetched }), { scratch, fetched: now });
    assert.equal(await fs.access(ran).then(() => true, () => false), false, 'the planted filter never ran');
    assert.equal(await git(scratch, 'rev-parse', 'HEAD'), now);
    assert.equal(await fs.access(path.join(scratch, 'gone.txt')).then(() => true, () => false), false, 'a file the new tip lacks is gone');
    assert.equal(await git(scratch, 'diff', '--name-status', was, now), 'D\tgone.txt\nA\tmoved.txt', 'both tips are in the copy, for the diff the turn is told to run');
  });

  test('makes a scratch copy of a repository whose Git LFS files only its remote can fill in (K-506)', async () => {
    const dir = path.join(root, 'lfs');
    const lfs = path.join(root, 'lfs.sh');
    await fs.writeFile(lfs, '#!/bin/sh\n[ -n "$GIT_LFS_SKIP_SMUDGE" ] && exec cat\necho "missing protocol" >&2\nexit 1\n', { mode: 0o755 });
    await sh('git', ['init', '-q', '-b', 'main', dir]);
    await fs.writeFile(path.join(dir, '.gitattributes'), '*.bin filter=lfs\n');
    await fs.writeFile(path.join(dir, 'old.bin'), 'version https://git-lfs.github.com/spec/v1\n');
    await git(dir, 'add', '.');
    await git(dir, 'commit', '-qm', 'Start');
    const tip = await git(dir, 'rev-parse', 'HEAD');
    await git(dir, 'update-ref', 'refs/remotes/origin/main', tip);
    const restore = setEnv({ GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'filter.lfs.smudge', GIT_CONFIG_VALUE_0: lfs, GIT_CONFIG_KEY_1: 'filter.lfs.required', GIT_CONFIG_VALUE_1: 'true' });
    try {
      const { scratch } = await bench.scratch({ dir, base: 'origin/main', tip });
      assert.match(await fs.readFile(path.join(scratch, 'old.bin'), 'utf8'), /^version/);
      await bench.drop(scratch);
    } finally {
      restore();
    }
  });

  test('a lab that does not open fails its turn alone, and the next turn opens one again', async () => {
    const work = path.join(root, 'lab-work');
    await fs.mkdir(work);
    const harness = { name: 'Fake', secrets: [], turn: async () => 'Done.', offers: () => ({ knobs: [] }), apply: async () => undefined } as unknown as Harness;
    const bench = new LocalBench([harness], undefined, path.join(root, 'lab-keys'));
    const run = () =>
      bench.turn(
        { harness: 'Fake', cwd: work, session: 's', resume: false, message: '', schema: {}, schemas: [], setup: { claudeMd: false, skills: [], noAttribution: false } },
        { signal: new AbortController().signal, permit: () => ({ ask: async () => ({ allow: true }), quiet: new Quiet(), done: () => undefined }) },
      );
    const open = Lab.open;
    let opened = 0;
    Lab.open = async () => {
      if (++opened === 1) throw new Error('No free port.');
      return undefined;
    };
    try {
      await assert.rejects(run(), /No free port/);
      assert.equal((await run()).answer, 'Done.');
      assert.equal(opened, 2);
    } finally {
      Lab.open = open;
    }
  });

  test('talk-only turns forward validated model and effort, drop invalid ones, and refuse non-talk harnesses', async () => {
    const work = path.join(root, 'talk-work');
    await fs.mkdir(work);
    const seen: Array<{ model?: string; effort?: string; talk?: boolean }> = [];
    const talkHarness = {
      name: 'Talker',
      asks: true,
      refusal: async () => undefined,
      found: async () => ({ path: '/bin/talker' }),
      offers: () => ({ knobs: ['own', 'talk'], models: ['claude-opus-5-5', 'claude-haiku-5-5'], efforts: { '': ['medium'], 'claude-opus-5-5': ['low', 'high'], 'claude-haiku-5-5': ['low'] } }),
      apply: async () => undefined,
      turn: async (turn: Parameters<Harness['turn']>[0]) => (seen.push({ model: turn.model, effort: turn.effort, talk: turn.talk }), { reply: 'ok' }),
    } as unknown as Harness;
    const toolHarness = {
      name: 'Codex',
      asks: true,
      refusal: async () => undefined,
      found: async () => ({ path: '/bin/codex' }),
      offers: () => ({ knobs: ['own'], models: ['gpt-5.5-codex'], efforts: { 'gpt-5.5-codex': ['medium'] } }),
      apply: async () => undefined,
      turn: async () => ({ reply: 'never' }),
    } as unknown as Harness;
    const runner = new LocalBench([talkHarness, toolHarness], undefined, path.join(root, 'talk-keys'));
    const run = (harness: string, model?: string, effort?: string) =>
      runner.turn(
        { harness, cwd: work, session: 's', resume: false, message: 'hi', schema: {}, schemas: [], setup: { claudeMd: false, skills: [], noAttribution: false }, talk: true, model, effort },
        { signal: new AbortController().signal },
      );
    await run('Talker', 'claude-opus-5-5', 'high');
    await run('Talker', 'claude-haiku-5-5', 'high');
    await run('Talker', 'unknown-model', 'medium');
    await assert.rejects(run('Codex', 'gpt-5.5-codex', 'medium'), /cannot run a talk-only turn/);
    assert.deepEqual(seen, [
      { model: 'claude-opus-5-5', effort: 'high', talk: true },
      { model: 'claude-haiku-5-5', effort: undefined, talk: true },
      { model: undefined, effort: 'medium', talk: true },
    ]);
  });

  test('lists all that a folder changed with its lines, committed or not, and shows one file at a time (R-26)', async () => {
    await commit('old.txt', 'old\n', 'Old');
    await commit('same.txt', 'same\n', 'Same');
    const dir = path.join(root, 'view');
    await bench.clone(dir, 'acme/app', await base('view'), 'origin/main');
    await git(dir, 'checkout', '-q', '-b', 'sums');
    await fs.writeFile(path.join(dir, 'sum.js'), 'one\ntwo\n');
    await fs.writeFile(path.join(dir, '*.md'), 'starred\n');
    await fs.rm(path.join(dir, 'old.txt'));
    await git(dir, 'add', '-A');
    await git(dir, 'commit', '-q', '-m', 'Sums');
    await fs.writeFile(path.join(dir, 'README.md'), '# Changed\n');
    await fs.writeFile(path.join(dir, 'new.js'), 'new\n');
    await fs.writeFile(path.join(dir, 'logo.bin'), Buffer.from([1, 0, 2]));
    const status = await git(dir, 'status', '--porcelain');
    await fs.utimes(path.join(dir, 'same.txt'), new Date(), new Date(Date.now() - 60_000));
    const index = () => fs.readFile(path.join(dir, '.git', 'index'));
    const before = await index();

    const list = await bench.changeList(dir, 'ask');
    assert.deepEqual({ ...list, files: list!.files.sort((a, b) => a.path.localeCompare(b.path)) }, {
      to: 'ask',
      branch: 'sums',
      base: 'origin/main',
      files: [{ path: '*.md', added: 1, removed: 0 }, { path: 'logo.bin' }, { path: 'new.js', added: 1, removed: 0 }, { path: 'old.txt', added: 0, removed: 1 }, { path: 'README.md', added: 1, removed: 1 }, { path: 'sum.js', added: 2, removed: 0 }],
    });
    const diff = async (file: string) => (await bench.patch(dir, 'ask', file))?.text ?? 'no diff';
    assert.match(await diff('sum.js'), /^new file mode 100644\n[^]*^\+one\n\+two$/m, 'a file the branch committed');
    assert.match(await diff('old.txt'), /^deleted file mode 100644\n[^]*^-old$/m, 'a deleted file');
    assert.match(await diff('README.md'), /^-# App\n\+# Changed$/m, 'a file that is not committed');
    assert.match(await diff('new.js'), /^new file mode 100644\n[^]*^\+new$/m, 'a new file git does not know');
    assert.match(await diff('logo.bin'), /^Binary files differ$/m, 'a binary file');
    assert.ok(!(await diff('*.md')).includes('Changed'), 'a name is never a pattern');
    assert.deepEqual(await index(), before, 'the index stays as it was');
    assert.equal(await git(dir, 'status', '--porcelain'), status);

    process.env.GIT_DIR = path.join(root, 'no-such-repository');
    try {
      assert.deepEqual((await bench.changeList(dir, 'ask'))!.files.length, 6, 'a GIT_DIR of the agent never picks the repository');
    } finally {
      delete process.env.GIT_DIR;
    }

    const bare = path.join(root, 'bare');
    await fs.mkdir(bare);
    assert.equal(await bench.changeList(bare, 'ask'), undefined, 'a folder with no Git repository');
    await sh('git', ['init', '-q', '-b', 'main', bare]);
    await fs.writeFile(path.join(bare, 'first.txt'), 'first\n');
    await git(bare, 'add', 'first.txt');
    assert.deepEqual(await bench.changeList(bare, 'ask'), { to: 'ask', branch: 'main', base: '', files: [{ path: 'first.txt', added: 1, removed: 0 }] }, 'a repository with no commit yet');
    assert.match((await bench.patch(bare, 'ask', 'first.txt'))!.text, /^\+first$/m);
  });

  test('a diff names only a file of the list, starts no program the repository configures and never reads where a link points (R-26)', async () => {
    const dir = path.join(root, 'safe');
    await bench.clone(dir, 'acme/app', await base('safe'), 'origin/main');
    const [ran, tool, secret] = [path.join(root, 'ran'), path.join(root, 'tool.sh'), path.join(root, 'secret.txt')];
    await fs.writeFile(tool, `#!/bin/sh\necho ran >> '${ran}'\n`, { mode: 0o755 });
    await fs.writeFile(secret, 'the key\nits second line\n');
    for (const name of ['diff.external', 'diff.tool.command', 'diff.tool.textconv', 'core.fsmonitor']) await git(dir, 'config', name, tool);
    await fs.writeFile(path.join(dir, '.gitattributes'), '* diff=tool\n');
    await fs.writeFile(path.join(dir, 'README.md'), '# Changed\n');
    await fs.symlink(secret, path.join(dir, 'link'));

    const list = await bench.changeList(dir, 'ask');
    assert.deepEqual(list!.files.find((f) => f.path === 'link'), { path: 'link', added: 1, removed: 0 }, 'a link counts as its one line');
    const link = (await bench.patch(dir, 'ask', 'link'))!.text;
    assert.ok(/^new file mode 120000$/m.test(link) && link.includes(`\n+${secret}`) && !link.includes('the key'), 'a link shows as a link');
    assert.match((await bench.patch(dir, 'ask', 'README.md'))!.text, /^\+# Changed$/m);
    assert.equal(await fs.readFile(ran, 'utf8').catch(() => ''), '', 'no external diff, text converter or file monitor ran');
    for (const file of [secret, '../secret.txt', 'two.txt', '.git/config', '.', '*']) assert.equal(await bench.patch(dir, 'ask', file), undefined, `${file} is not in the list`);

    const outside = path.join(root, 'outside');
    await fs.mkdir(outside);
    await fs.writeFile(path.join(outside, 'null'), 'the key\n');
    await fs.symlink(outside, path.join(dir, 'folder'));
    assert.equal((await bench.patch(dir, 'ask', 'folder'))!.text, `new file mode 120000\n@@ -0,0 +1,1 @@\n+${outside}\n\\ No newline at end of file`, 'a link to a folder shows as a link too');
  });

  test('a folder inside a bigger repository shows only itself, and one whose repository keeps its files elsewhere shows nothing (R-26)', async () => {
    const home = path.join(root, 'home-repo');
    const dir = path.join(home, 'code', 'proj');
    await fs.mkdir(dir, { recursive: true });
    await fs.mkdir(path.join(home, '.ssh'));
    await sh('git', ['init', '-q', '-b', 'main', home]);
    await fs.writeFile(path.join(home, 'notes.txt'), 'old\n');
    await fs.writeFile(path.join(dir, 'app.js'), 'old\n');
    await git(home, 'add', '-A');
    await git(home, 'commit', '-q', '-m', 'Home');
    await git(home, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    await fs.writeFile(path.join(home, 'committed.txt'), 'committed\n');
    await git(home, 'add', '-A');
    await git(home, 'commit', '-q', '-m', 'More');
    for (const file of [path.join(home, 'notes.txt'), path.join(home, '.ssh', 'id_test'), path.join(dir, 'app.js'), path.join(dir, 'new.js')]) await fs.writeFile(file, 'changed\n');
    await git(home, 'config', 'diff.relative', 'true');
    assert.deepEqual((await bench.changeList(dir, 'ask'))!.files, [{ path: 'code/proj/app.js', added: 1, removed: 1 }, { path: 'code/proj/new.js', added: 1, removed: 0 }]);
    assert.match((await bench.patch(dir, 'ask', 'code/proj/app.js'))!.text, /^-old\n\+changed$/m);
    assert.match((await bench.patch(dir, 'ask', 'code/proj/new.js'))!.text, /^\+changed$/m);
    for (const file of ['notes.txt', 'committed.txt', '.ssh/id_test']) assert.equal(await bench.patch(dir, 'ask', file), undefined, `${file} is outside the folder`);

    const away = path.join(root, 'away');
    await sh('git', ['init', '-q', '-b', 'main', away]);
    await git(away, 'config', 'core.worktree', home);
    assert.equal(await bench.changeList(away, 'ask'), undefined);
    assert.equal(await bench.patch(away, 'ask', 'notes.txt'), undefined);
  });

  test('in a clone that lacks an old version, the view fetches nothing and starts no program (R-26)', async () => {
    const dir = path.join(root, 'partial');
    const [ran, tool] = [path.join(root, 'fetched'), path.join(root, 'fetch.sh')];
    await fs.writeFile(tool, `#!/bin/sh\necho ran >> '${ran}'\nexec git-upload-pack "$@"\n`, { mode: 0o755 });
    const source = path.join(root, 'partial-source');
    await sh('git', ['init', '-q', '-b', 'main', source]);
    for (const text of ['one\n', 'two\n']) {
      await fs.writeFile(path.join(source, 'a.txt'), text);
      await git(source, 'add', '-A');
      await git(source, 'commit', '-q', '-m', text.trim());
    }
    await git(source, 'config', 'uploadpack.allowFilter', 'true');
    await sh('git', ['clone', '-q', '--filter=blob:none', `file://${source}`, dir]);
    await git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD~1');
    await git(dir, 'config', 'remote.origin.uploadpack', tool);
    await git(dir, 'config', 'protocol.file.allow', 'always');
    await fs.writeFile(path.join(dir, 'new.txt'), 'new\n');
    const packs = () => fs.readdir(path.join(dir, '.git', 'objects', 'pack'));
    const before = await packs();
    assert.deepEqual((await bench.changeList(dir, 'ask'))!.files, [{ path: 'a.txt' }, { path: 'new.txt' }], 'the files show, with no count');
    await assert.rejects(bench.patch(dir, 'ask', 'a.txt'), { message: NO_OLD_VERSION });
    assert.deepEqual([await packs(), await fs.readFile(ran, 'utf8').catch(() => '')], [before, '']);
  });

  test('a look that Git fails or never ends is an error, never an empty list (R-26)', async (t) => {
    const dir = path.join(root, 'failing');
    await bench.clone(dir, 'acme/app', await base('failing'), 'origin/main');
    await fs.writeFile(path.join(dir, '.gitattributes'), '*.md filter=big\n');
    await fs.writeFile(path.join(dir, 'README.md'), '# Changed\n');
    await git(dir, 'config', 'filter.big.required', 'true');
    await git(dir, 'config', 'filter.big.clean', '/nowhere/git-lfs');
    await assert.rejects(bench.changeList(dir, 'ask'));
    await assert.rejects(bench.patch(dir, 'ask', 'README.md'));

    await git(dir, 'config', 'filter.big.clean', 'sleep 20; cat');
    const { timeout } = AbortSignal;
    const waits: number[] = [];
    t.mock.method(AbortSignal, 'timeout', (ms: number) => (waits.push(ms), timeout.call(AbortSignal, 500)));
    await assert.rejects(bench.changeList(dir, 'ask'), { name: 'AbortError' });
    assert.ok(waits.length === 1 && waits[0]! < 45_000, 'one limit for the whole look, shorter than the page waits');
    t.mock.restoreAll();

    await git(dir, 'config', '--remove-section', 'filter.big');
    assert.equal((await bench.changeList(dir, 'ask'))!.files.length, 2);
    const shut = path.join(dir, 'shut');
    await fs.mkdir(shut, { mode: 0 });
    await assert.rejects(bench.changeList(dir, 'ask'), /could not open directory/, 'a folder Git cannot open');
    await fs.rmdir(shut);
    await fs.writeFile(path.join(dir, '.git', 'index'), 'junk');
    await assert.rejects(bench.changeList(dir, 'ask'));
    assert.deepEqual(await bench.changes(dir), { branch: '', files: [] }, 'a turn goes on without the note on other pull requests');
  });

  test('counts every file of a long list, and shows a diff whatever colors, submodules or repositories a folder holds (R-26)', async () => {
    const dir = path.join(root, 'many');
    await bench.clone(dir, 'acme/app', await base('many'), 'origin/main');
    const long = path.join(dir, 'd'.repeat(200));
    await fs.mkdir(long);
    for (let i = 0; i < 6000; i++) await fs.writeFile(path.join(long, `${i}`), '');
    const list = (await bench.changeList(dir, 'ask'))!;
    assert.equal(list.files.length + list.more!, 6000);
    await fs.rm(long, { recursive: true });

    await fs.writeFile(path.join(dir, 'README.md'), '# Changed\n');
    await git(dir, 'config', 'color.ui', 'always');
    assert.match((await bench.patch(dir, 'ask', 'README.md'))!.text, /^@@ .*\n-# App\n\+# Changed$/m);

    await sh('git', ['init', '-q', path.join(dir, 'nested')]);
    assert.deepEqual((await bench.changeList(dir, 'ask'))!.files.at(-1), { path: 'nested/' });
    assert.equal((await bench.patch(dir, 'ask', 'nested/'))!.text, '');

    const [ran, tool, sub] = [path.join(root, 'sub-ran'), path.join(root, 'sub-tool.sh'), path.join(dir, 'sub')];
    await fs.writeFile(tool, `#!/bin/sh\necho ran >> '${ran}'\n`, { mode: 0o755 });
    await git(dir, '-c', 'protocol.file.allow=always', 'submodule', '--quiet', 'add', source, 'sub');
    await git(dir, 'commit', '-q', '-m', 'Sub');
    await git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    await git(dir, 'config', 'submodule.sub.ignore', 'none');
    await git(dir, 'config', 'diff.submodule', 'diff');
    for (const name of ['diff.external', 'core.fsmonitor']) await git(sub, 'config', name, tool);
    await fs.writeFile(path.join(sub, 'README.md'), '# In the submodule\n');
    assert.equal((await bench.changeList(dir, 'ask'))!.files.find((f) => f.path === 'sub'), undefined, 'what is not committed in a submodule shows only there');
    await git(sub, '-c', 'core.fsmonitor=false', 'commit', '-q', '-a', '-m', 'Moved');
    assert.deepEqual((await bench.changeList(dir, 'ask'))!.files.find((f) => f.path === 'sub'), { path: 'sub', added: 1, removed: 1 });
    assert.match((await bench.patch(dir, 'ask', 'sub'))!.text, /^-Subproject commit \w+\n\+Subproject commit \w+$/m, 'a submodule shows the commit it moved to');
    assert.equal(await fs.readFile(ran, 'utf8').catch(() => ''), '', 'and nothing of its own configuration ran');
  });

  test('a run\'s worktree shows through the checkout, whatever its own .git says, and a long diff or list is cut (R-26)', async () => {
    const dir = path.join(root, 'apart');
    await bench.clone(dir, 'acme/app', await base('apart'), 'origin/main');
    const { worktree } = await new LocalBench([], undefined, path.join(root, 'runner')).prepare({ dir, slug: 'k-9-view', taken: [], tip: await git(dir, 'rev-parse', 'origin/main') });
    await fs.writeFile(path.join(worktree, '.git'), 'gitdir: /nowhere\n');
    await fs.writeFile(path.join(worktree, 'long.txt'), `${'x'.repeat(63)}\n`.repeat(2 << 14));
    for (let i = 0; i < 400; i++) await fs.writeFile(path.join(worktree, `${i}-${'n'.repeat(60)}.txt`), '');
    const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

    const list = (await bench.changeList(worktree, 'a'.repeat(64)))!;
    assert.equal(list.branch, 'agent/k-9-view');
    assert.ok(list.more! > 0 && list.files.length + list.more! === 401, 'the list says how many files are missing');
    assert.ok(bytes(list) <= LIMITS.fileListBytes && bytes(list) > LIMITS.fileListBytes - 200, 'and fills one message');
    const long = (await bench.patch(worktree, 'ask', 'long.txt'))!;
    assert.ok(long.cut && long.text.includes(`\n+${'x'.repeat(63)}\n`), 'a long diff keeps its start and says it is cut');
    assert.ok(bytes(long.text) <= LIMITS.patchBytes && bytes(long.text) > LIMITS.patchBytes - 200);
    await fs.rm(worktree, { recursive: true });
    assert.equal(await bench.changeList(worktree, 'ask'), undefined, 'a worktree that is gone');
  });
});
