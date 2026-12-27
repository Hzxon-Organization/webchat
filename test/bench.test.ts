import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { promisify } from 'node:util';
import { LocalBench, PrerequisitesMissing } from '../agent/bench.ts';
import { Lab } from '../agent/browser.ts';
import type { Harness } from '../agent/harness.ts';
import { Quiet } from '../agent/runner.ts';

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

    const file = path.join(root, 'work-out.bundle');
    assert.equal(await bench.bundle({ worktree, branch, since: head, file }), undefined, 'nothing new since the head');
    const made = await bench.bundle({ worktree, branch, since: tip, file });
    assert.equal(made?.head, head);
    assert.equal((await git(dir, 'bundle', 'list-heads', file)).split('\n').map((l) => l.split(' ')[1]).join(), `refs/heads/${branch}`);
    await assert.rejects(bench.bundle({ worktree, branch: 'agent/other', since: tip, file }), /not on agent\/other/);
    assert.equal(await runner.prepare({ dir, slug: 'k-7-sums', taken: ['agent/k-7-sums-2'], tip }).then((p) => p.branch), 'agent/k-7-sums-3', 'a name here or taken elsewhere is skipped');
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
      const { first, fork } = await start('many');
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
});
