import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { promisify } from 'node:util';
import { Keep, repoHome } from '../agent/keep.ts';

const sh = promisify(execFile);
const REPO = 'acme/app';

describe("the keyholder's clone", () => {
  let root: string;
  let data: string;
  let origin: string;
  let work: string;
  let keep: Keep;
  let base: { ref: string; tip: string };
  let global: string | undefined;
  const git = (dir: string, ...args: string[]) => sh('git', ['-C', dir, '-c', 'user.name=Alice', '-c', 'user.email=alice@example.com', ...args]).then((r) => r.stdout.trim());
  const atOrigin = (...args: string[]) => sh('git', ['--git-dir', origin, ...args]).then((r) => r.stdout.trim());
  const inClone = (...args: string[]) => sh('git', ['--git-dir', path.join(repoHome(data, REPO), 'git'), ...args]).then((r) => r.stdout.trim());
  const stand = (repo: string, bare: string) => fs.appendFile(process.env.GIT_CONFIG_GLOBAL!, `[url "${bare}"]\n\tinsteadOf = https://github.com/${repo}.git\n`);
  async function bundle(name: string, branch: string, since: string, ...more: string[]) {
    const file = path.join(root, `${name}.bundle`);
    await git(work, 'bundle', 'create', '-q', file, `refs/heads/${branch}`, ...more, `^${since}`);
    return file;
  }
  const commit = async (branch: string, file: string, from: string) => {
    await git(work, 'switch', '-q', '-C', branch, from);
    await fs.writeFile(path.join(work, file), `${file}\n`);
    await git(work, 'add', file);
    await git(work, 'commit', '-q', '-m', `Add ${file}`);
    return git(work, 'rev-parse', 'HEAD');
  };

  before(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-keep-')));
    [data, origin, work] = [path.join(root, 'data'), path.join(root, 'origin.git'), path.join(root, 'work')];
    global = process.env.GIT_CONFIG_GLOBAL;
    process.env.GIT_CONFIG_GLOBAL = path.join(root, 'gitconfig');
    // Git ends a fetch, push or commit by starting maintenance that goes on after the command
    // returns, and its repack would write into the folder while `after` removes it (K-132).
    await fs.writeFile(process.env.GIT_CONFIG_GLOBAL, '[maintenance]\n\tauto = false\n');
    await stand(REPO, origin);
    await sh('git', ['init', '-q', '--bare', '-b', 'main', origin]);
    await sh('git', ['clone', '-q', origin, work]);
    await fs.writeFile(path.join(work, 'README.md'), '# App\n');
    await git(work, 'add', 'README.md');
    await git(work, 'commit', '-q', '-m', 'Start');
    await git(work, 'push', '-q', 'origin', 'main');
    keep = new Keep({ dataDir: data });
    base = await keep.fetch(REPO);
  });
  after(async () => {
    if (global === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = global;
    await fs.rm(root, { recursive: true, force: true });
  });

  test('keeps a bare clone of its own with no hooks, and names the default branch and its commit', async () => {
    assert.equal(base.ref, 'origin/main');
    assert.equal(base.tip, await git(work, 'rev-parse', 'main'));
    assert.equal(await inClone('rev-parse', '--is-bare-repository'), 'true');
    assert.equal((await fs.readdir(path.join(repoHome(data, REPO), 'git'))).includes('hooks'), false);
  });

  test('says that a repository has no commit, and fetches it once it has one (K-523)', async () => {
    const [bare, first] = [path.join(root, 'fresh.git'), path.join(root, 'fresh')];
    await sh('git', ['init', '-q', '--bare', '-b', 'main', bare]);
    await stand('acme/fresh', bare);
    await assert.rejects(keep.fetch('acme/fresh'), { message: 'acme/fresh has no commit on its default branch on GitHub yet. Push a first one, then ask again.' });
    await sh('git', ['clone', '-q', bare, first]);
    await git(first, 'commit', '-q', '--allow-empty', '-m', 'First');
    await git(first, 'push', '-q', 'origin', 'HEAD:main');
    assert.deepEqual(await keep.fetch('acme/fresh'), { ref: 'origin/main', tip: await git(first, 'rev-parse', 'HEAD') });
    await stand('acme/gone', path.join(root, 'gone.git'));
    await assert.rejects(keep.fetch('acme/gone'), (error: Error) => !/no commit/.test(error.message), 'a repository out of reach is another matter');
  });

  test('names only the paths the default branch holds, so a check cites only code that exists (D-208)', async () => {
    assert.deepEqual(await keep.holds(REPO, base.tip, ['README.md', 'src/none.ts', 'README.md/x']), ['README.md']);
    assert.deepEqual(await keep.holds(REPO, base.tip, []), []);
  });

  test("names a renamed file by both paths, as its pull request's files do (K-90)", async () => {
    await git(work, 'switch', '-q', '-C', 'agent/k-90-move', base.tip);
    await git(work, 'mv', 'README.md', 'GUIDE.md');
    await fs.writeFile(path.join(work, 'new.txt'), 'new\n');
    await git(work, 'add', '-A');
    await git(work, 'commit', '-q', '-m', 'Move README');
    await git(work, 'push', '-q', 'origin', 'agent/k-90-move');
    await keep.fetch(REPO);
    const files = await keep.changed(REPO, 'origin/main', 'refs/remotes/origin/agent/k-90-move');
    assert.deepEqual(files.sort(), ['GUIDE.md', 'README.md', 'new.txt']);
  });

  test("names a file with an accent, a tab or quotes as GitHub does, so it matches another draft's", async () => {
    const odd = ['résumé.md', 'a\tb "c".txt'];
    await git(work, 'switch', '-q', '-C', 'agent/odd-names', base.tip);
    for (const file of odd) await fs.writeFile(path.join(work, file), 'x\n');
    await git(work, 'add', '-A');
    await git(work, 'commit', '-q', '-m', 'Add odd names');
    await git(work, 'push', '-q', 'origin', 'agent/odd-names');
    await keep.fetch(REPO);
    assert.deepEqual((await keep.changed(REPO, 'origin/main', 'refs/remotes/origin/agent/odd-names')).sort(), odd.sort());
  });

  test("takes a bundle of exactly the run's agent branch, and pushes it without force", async () => {
    const head = await commit('agent/k-1-good', 'a.txt', base.tip);
    assert.equal(await keep.acceptBundle(REPO, await bundle('good', 'agent/k-1-good', base.tip), { branch: 'agent/k-1-good', since: base.tip }), head);
    assert.equal(await atOrigin('rev-parse', '--verify', '-q', 'refs/heads/agent/k-1-good').catch(() => ''), '', 'taking it pushes nothing');
    await keep.push(REPO, 'agent/k-1-good', head);
    assert.equal(await atOrigin('rev-parse', 'refs/heads/agent/k-1-good'), head);
    assert.ok((await keep.branches(REPO)).includes('agent/k-1-good'));
    const next = await commit('agent/k-1-good', 'b.txt', head);
    assert.equal(await keep.acceptBundle(REPO, await bundle('round', 'agent/k-1-good', head), { branch: 'agent/k-1-good', since: head }), next);
    assert.deepEqual([await keep.foreign(REPO, 'agent/k-1-good', next), await keep.foreign(REPO, 'agent/k-1-good', base.tip), await keep.foreign(REPO, 'agent/k-1-none', next)], [false, true, false], 'a branch that holds commits the work lacks is not its own');
  });

  test('a refused push leaves the branch free, so a commit GitHub refuses can be rewritten (D-409)', async () => {
    const branch = 'agent/k-1-refused';
    const since = base.tip;
    const hook = path.join(origin, 'hooks', 'pre-receive');
    await fs.writeFile(hook, '#!/bin/sh\necho "GH013: a secret" >&2\nexit 1\n', { mode: 0o755 });
    const take = async (name: string) => keep.acceptBundle(REPO, await bundle(name, branch, since), { branch, since });
    await commit(branch, 'secret.txt', since);
    await assert.rejects(keep.push(REPO, branch, await take('secret')), /GH013: a secret/);
    await fs.rm(hook);
    const clean = await commit(branch, 'clean.txt', since);
    await keep.push(REPO, branch, await take('clean'));
    assert.equal(await atOrigin('rev-parse', `refs/heads/${branch}`), clean);
  });

  test('refuses a bundle that moves main, mixes in another ref, or is for another branch, and moves nothing', async () => {
    await commit('main', 'moved.txt', base.tip);
    const moves = await bundle('main', 'main', base.tip);
    await git(work, 'switch', '-q', '-C', 'main', base.tip);
    await assert.rejects(keep.acceptBundle(REPO, moves, { branch: 'main', since: base.tip }), /no branch an agent may push/);
    await assert.rejects(keep.acceptBundle(REPO, moves, { branch: 'agent/k-2', since: base.tip }), /holds more than/);

    await commit('agent/k-2-mixed', 'm.txt', base.tip);
    await git(work, 'branch', '-f', 'agent/k-2-other', 'agent/k-2-mixed');
    const mixed = await bundle('mixed', 'agent/k-2-mixed', base.tip, 'refs/heads/agent/k-2-other');
    await assert.rejects(keep.acceptBundle(REPO, mixed, { branch: 'agent/k-2-mixed', since: base.tip }), /holds more than/);
    const other = await bundle('other', 'agent/k-2-other', base.tip);
    await assert.rejects(keep.acceptBundle(REPO, other, { branch: 'agent/k-2-mixed', since: base.tip }), /holds more than/);
    assert.deepEqual((await keep.branches(REPO)).filter((b) => b.startsWith('agent/k-2')), []);
    assert.equal((await keep.fetch(REPO)).tip, base.tip, 'main stays');
  });

  test('refuses a bundle that rewinds its branch, or does not start from where the run began', async () => {
    const first = await commit('agent/k-3-rewind', 'one.txt', base.tip);
    await keep.acceptBundle(REPO, await bundle('one', 'agent/k-3-rewind', base.tip), { branch: 'agent/k-3-rewind', since: base.tip });
    const second = await commit('agent/k-3-rewind', 'two.txt', first);
    await keep.acceptBundle(REPO, await bundle('two', 'agent/k-3-rewind', first), { branch: 'agent/k-3-rewind', since: first });
    await keep.push(REPO, 'agent/k-3-rewind', second);
    await commit('agent/k-3-rewind', 'other.txt', base.tip);
    await assert.rejects(keep.acceptBundle(REPO, await bundle('rewound', 'agent/k-3-rewind', base.tip), { branch: 'agent/k-3-rewind', since: base.tip }), /would drop commits/);
    assert.equal(await inClone('rev-parse', 'refs/heads/agent/k-3-rewind'), second, 'the branch stays where it was');
    await commit('agent/k-3-since', 'since.txt', base.tip);
    await assert.rejects(keep.acceptBundle(REPO, await bundle('since', 'agent/k-3-since', base.tip), { branch: 'agent/k-3-since', since: first }), /does not start from/);
    assert.equal(await inClone('rev-parse', '--verify', '-q', 'refs/heads/agent/k-3-since').catch(() => ''), '');
  });

  test('refuses a bundle that is too large, or changed on its way', async () => {
    await commit('agent/k-4-big', 'big.txt', base.tip);
    const file = await bundle('big', 'agent/k-4-big', base.tip);
    const small = new Keep({ dataDir: data, maxBundle: 10 });
    await assert.rejects(small.acceptBundle(REPO, file, { branch: 'agent/k-4-big', since: base.tip }), /too large/);
    const reported = { bytes: (await fs.stat(file)).size, sha256: '0'.repeat(64) };
    await assert.rejects(keep.acceptBundle(REPO, file, { branch: 'agent/k-4-big', since: base.tip, reported }), /changed on its way/);
  });

  test('refuses a bundle whose objects fail fsck', async () => {
    const tree = await git(work, 'rev-parse', `${base.tip}^{tree}`);
    const text = path.join(root, 'broken-commit');
    await fs.writeFile(text, `tree ${tree}\nparent ${base.tip}\nauthor Mallory 0 +0000\ncommitter Mallory 0 +0000\n\nBroken\n`);
    await git(work, 'update-ref', 'refs/heads/agent/k-5-fsck', await git(work, 'hash-object', '-t', 'commit', '--literally', '-w', text));
    await assert.rejects(keep.acceptBundle(REPO, await bundle('fsck', 'agent/k-5-fsck', base.tip), { branch: 'agent/k-5-fsck', since: base.tip }), /fsck|badEmail|missingEmail|invalid/i);
    assert.equal((await keep.branches(REPO)).includes('agent/k-5-fsck'), false);
  });

  test('sends the whole default branch when the runner cannot have its base', async () => {
    const more = await commit('main', 'more.txt', base.tip);
    await git(work, 'push', '-q', 'origin', 'main');
    const now = await keep.fetch(REPO);
    assert.equal(now.tip, more);
    const empty = path.join(root, 'empty');
    await sh('git', ['init', '-q', empty]);
    const verifies = (file: string) => sh('git', ['-C', empty, 'bundle', 'verify', '-q', file]).then(() => true, () => false);
    const part = path.join(root, 'part.bundle');
    await keep.baseBundle(REPO, part, now.ref, base.tip);
    assert.equal(await verifies(part), false, 'from a commit the runner has, it holds only what is new');
    const full = path.join(root, 'full.bundle');
    await keep.baseBundle(REPO, full, now.ref, '1'.repeat(40));
    assert.equal(await verifies(full), true, 'from a commit the clone lacks, it holds all');
    const again = path.join(root, 'again.bundle');
    await keep.baseBundle(REPO, again, now.ref, now.tip);
    assert.equal(await verifies(again), true, 'with nothing new, it holds all');
  });

  test("counts only a clean merge of the base as nobody's work, as the landing line's update makes it (R-112)", async () => {
    const head = await commit('agent/k-1-land', 'land.txt', base.tip);
    const news = await commit('land-base', 'news.txt', base.tip);
    await git(work, 'switch', '-q', 'agent/k-1-land');
    await git(work, 'merge', '-q', '--no-edit', 'land-base');
    const clean = await git(work, 'rev-parse', 'HEAD');
    await fs.writeFile(path.join(work, 'land.txt'), 'changed in the merge\n');
    await git(work, 'commit', '-q', '--amend', '-a', '--no-edit');
    const sneaky = await git(work, 'rev-parse', 'HEAD');
    const plain = await commit('agent/k-1-plain', 'plain.txt', head);
    await git(work, 'push', '-q', 'origin', 'land-base', `${clean}:refs/heads/clean`, `${sneaky}:refs/heads/sneaky`, 'agent/k-1-plain');
    await keep.fetch(REPO);
    const updates = (from: string, next: string) => keep.updates(REPO, from, next, 'origin/land-base');
    assert.equal(await updates(head, clean), true);
    assert.equal(await updates(head, sneaky), false, 'a merge that changes a file of its own');
    assert.equal(await updates(head, plain), false, 'a commit of its own');
    assert.equal(await updates(news, clean), false, 'a merge onto another head');
  });

  test('follows the default branch to its new name, also for a pull request from before, and forgets a branch that is gone (K-468)', async () => {
    const head = await commit('agent/k-2-named', 'named.txt', base.tip);
    await git(work, 'push', '-q', 'origin', 'agent/k-2-named', `${base.tip}:refs/heads/fix`);
    await keep.fetch(REPO);
    await sh('git', ['--git-dir', origin, 'branch', '-m', 'main', 'trunk']);
    await sh('git', ['--git-dir', origin, 'symbolic-ref', 'HEAD', 'refs/heads/trunk']);
    await sh('git', ['--git-dir', origin, 'branch', '-D', 'fix']);
    await git(work, 'push', '-q', 'origin', `${base.tip}:refs/heads/fix/sums`);
    const now = await keep.fetch(REPO);
    assert.deepEqual([now.ref, now.tip], ['origin/trunk', (await sh('git', ['--git-dir', origin, 'rev-parse', 'trunk'])).stdout.trim()]);
    assert.deepEqual(await keep.changed(REPO, 'origin/main', head), ['named.txt']);
  });
});
