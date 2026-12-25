import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { promisify } from 'node:util';
import { Keep } from '../agent/keep.ts';

const sh = promisify(execFile);
const SCRIPT = path.resolve('scripts/claim.sh');
const GIT = ['-c', 'user.name=Alice', '-c', 'user.email=alice@example.com'];
const ALICE = { GIT_AUTHOR_NAME: 'Alice', GIT_AUTHOR_EMAIL: 'alice@example.com', GIT_COMMITTER_NAME: 'Alice', GIT_COMMITTER_EMAIL: 'alice@example.com' };

// Each fake refuses `gh pr`, as a Claude Code cloud session does.
const FAKE_GH = `#!/bin/sh
case "$*" in
  "api repos/{owner}/{repo}/pulls?"*"&page=1 "*)
    : > "$FAKE_GH_DIR/listed-$$"
    n=0
    while [ "$(ls "$FAKE_GH_DIR" | grep -c '^listed-')" -lt 2 ] && [ $n -lt 100 ]; do sleep 0.1; n=$((n + 1)); done
    ;; # the script's --jq filter prints nothing for no pull request
  "api repos/{owner}/{repo}/pulls?"*) ;;
  "api repos/{owner}/{repo}/pulls -F draft=true -f base=main -f head=claude/k12-"*) echo "https://github.com/acme/app/pull/1" ;;
  *) exit 1 ;;
esac
`;

const OLD_CLAIM_GH = `#!/bin/sh
case "$*" in
  "api repos/{owner}/{repo}/pulls?"*"&per_page=100&page=2 "*) echo '#1 fix: Totals are off (K-14)' ;;
  "api "*) ;;
  *) exit 1 ;;
esac
`;

const LISTED_PULLS = [
  { number: 1, title: 'docs(roadmap): Correct two entries', body: 'This claims no item. K-20 now says how to reproduce it.' },
  { number: 2, title: 'fix: Add up the sums', body: 'Claims K-21. Checked 2026-12-25: K-20 is another bug.' },
  { number: 3, title: 'feat: Show the sums', body: 'Stacked on #2. Claims R-16 and K-22.' },
];
const LISTED_GH = `#!/bin/sh
case "$*" in
  "api repos/{owner}/{repo}/pulls?"*"&page=1 "*) ;;
  "api "*) exit 0 ;;
  *) exit 1 ;;
esac
while [ "$1" != --jq ]; do shift; done
echo '${JSON.stringify(LISTED_PULLS)}' | jq -r "$2"
`;

describe('claiming an item that another claim takes at the same time', () => {
  let root: string;
  let origin: string;
  let global: string | undefined;
  const git = (dir: string, ...args: string[]) => sh('git', ['-C', dir, ...GIT, ...args]).then((r) => r.stdout.trim());

  before(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-claim-')));
    origin = path.join(root, 'origin.git');
    global = process.env.GIT_CONFIG_GLOBAL;
    process.env.GIT_CONFIG_GLOBAL = path.join(root, 'gitconfig');
    await fs.writeFile(process.env.GIT_CONFIG_GLOBAL, `[url "${origin}"]\n\tinsteadOf = https://github.com/acme/app.git\n`);
    await sh('git', ['init', '-q', '--bare', '-b', 'main', origin]);
    const seed = path.join(root, 'seed');
    await sh('git', ['clone', '-q', origin, seed]);
    await fs.mkdir(path.join(seed, 'docs'), { recursive: true });
    await fs.writeFile(path.join(seed, 'docs/roadmap.md'), '### K-12: Sums are off\n\nStatus: Open.\n');
    await fs.writeFile(path.join(seed, 'docs/roadmap-done.md'), '| Work | Where |\n| --- | --- |\n');
    await fs.writeFile(path.join(seed, 'docs/decisions.md'), '');
    await git(seed, 'add', '.');
    await git(seed, 'commit', '-q', '-m', 'Start');
    await git(seed, 'push', '-q', 'origin', 'main');
    await fs.mkdir(path.join(root, 'bin'));
    await fs.writeFile(path.join(root, 'bin/gh'), FAKE_GH, { mode: 0o755 });
    await fs.mkdir(path.join(root, 'listed'));
  });
  after(async () => {
    if (global === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = global;
    await fs.rm(root, { recursive: true, force: true });
  });

  test('of two runs of scripts/claim.sh, exactly one gets it, and the other names the first', async () => {
    const claim = async (name: string) => {
      const dir = path.join(root, name);
      await sh('git', ['clone', '-q', origin, dir]);
      await git(dir, 'switch', '-q', '-c', `claude/k12-${name}`);
      const child = spawn('sh', [SCRIPT, '-c', 'Read K-12 on main.', '-t', 'a.ts', 'K-12', `fix: Claim ${name}`], {
        cwd: dir,
        env: { ...process.env, ...ALICE, PATH: `${path.join(root, 'bin')}:${process.env.PATH}`, FAKE_GH_DIR: path.join(root, 'listed') },
      });
      let stderr = '';
      child.stderr.on('data', (chunk) => (stderr += chunk));
      const status = await new Promise<number | null>((done) => child.on('close', done));
      return { status, stderr };
    };
    const [a, b] = await Promise.all([claim('a'), claim('b')]);
    assert.deepEqual([a.status, b.status].sort(), [0, 1], `${a.stderr}\n${b.stderr}`);
    const [won, lost, winner] = a.status === 0 ? [a, b, 'a'] : [b, a, 'b'];
    assert.match(lost.stderr, new RegExp(`K-12 is already claimed: Claim K-12 for claude/k12-${winner}`), won.stderr);
    assert.equal(await sh('git', ['--git-dir', origin, 'tag', '-l', 'claim/*']).then((r) => r.stdout.trim()), 'claim/K-12');
  });

  test("of two agents' claims of one card, exactly one gets it, and the other names the first", async () => {
    const tip = await sh('git', ['--git-dir', origin, 'rev-parse', 'main']).then((r) => r.stdout.trim());
    const claim = (name: string) => new Keep({ dataDir: path.join(root, `data-${name}`) }).claim('acme/app', 'K-7', `agent/k-7-${name}`, tip);
    await Promise.all(['a', 'b'].map((name) => new Keep({ dataDir: path.join(root, `data-${name}`) }).fetch('acme/app')));
    const results = await Promise.allSettled([claim('a'), claim('b')]);
    assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    const lost = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')!;
    const winner = results[0]!.status === 'fulfilled' ? 'a' : 'b';
    assert.match(String(lost.reason), new RegExp(`K-7 is already claimed: Claim K-7 for agent/k-7-${winner}`));
    await new Keep({ dataDir: path.join(root, `data-${winner}`) }).release('acme/app', 'K-7');
    assert.equal(await sh('git', ['--git-dir', origin, 'tag', '-l', 'claim/K-7']).then((r) => r.stdout.trim()), '');
    await claim('b');
  });

  test('an older open pull request that names the item refuses the claim, past the 100 that GitHub lists on a page', async () => {
    const dir = path.join(root, 'late');
    await sh('git', ['clone', '-q', origin, dir]);
    await git(dir, 'switch', '-q', '-c', 'claude/k14-late');
    await fs.appendFile(path.join(dir, 'docs/roadmap.md'), '\n### K-14: Totals are off\n\nStatus: Ready.\n');
    await fs.mkdir(path.join(root, 'late-bin'));
    await fs.writeFile(path.join(root, 'late-bin/gh'), OLD_CLAIM_GH, { mode: 0o755 });
    const env = { ...process.env, ...ALICE, PATH: `${path.join(root, 'late-bin')}:${process.env.PATH}` };
    const run = await sh('sh', [SCRIPT, '-c', 'Read K-14 on main.', 'K-14', 'fix: Total the sums'], { cwd: dir, env }).then(() => ({ code: 0, stderr: '' }), (error: { code: number; stderr: string }) => error);
    assert.equal(run.code, 1, run.stderr);
    assert.match(run.stderr, /K-14 is already claimed by an open pull request:\n#1 fix: Totals are off \(K-14\)/);
  });

  test('nothing is claimed when GitHub does not list the open pull requests', async () => {
    const dir = path.join(root, 'unlisted');
    await sh('git', ['clone', '-q', origin, dir]);
    await git(dir, 'switch', '-q', '-c', 'claude/k15-unlisted');
    await fs.appendFile(path.join(dir, 'docs/roadmap.md'), '\n### K-15: Sums are slow\n\nStatus: Ready.\n');
    await fs.mkdir(path.join(root, 'unlisted-bin'));
    await fs.writeFile(path.join(root, 'unlisted-bin/gh'), '#!/bin/sh\ncase "$*" in *"&page=1 "*) exit 1 ;; esac\n', { mode: 0o755 });
    const env = { ...process.env, ...ALICE, PATH: `${path.join(root, 'unlisted-bin')}:${process.env.PATH}` };
    await assert.rejects(sh('sh', [SCRIPT, '-c', 'Read K-15 on main.', 'K-15', 'fix: Speed up the sums'], { cwd: dir, env }));
    assert.equal(await sh('git', ['--git-dir', origin, 'tag', '-l', 'claim/K-15']).then((r) => r.stdout.trim()), '');
  });

  test('an open pull request takes only the items it claims, not every one its text mentions', async () => {
    await fs.mkdir(path.join(root, 'listed-bin'));
    await fs.writeFile(path.join(root, 'listed-bin/gh'), LISTED_GH, { mode: 0o755 });
    const env = { ...process.env, ...ALICE, PATH: `${path.join(root, 'listed-bin')}:${process.env.PATH}` };
    const claim = async (item: string) => {
      const dir = path.join(root, item);
      await sh('git', ['clone', '-q', origin, dir]);
      await git(dir, 'switch', '-q', '-c', `claude/${item.toLowerCase()}-sums`);
      await fs.appendFile(path.join(dir, 'docs/roadmap.md'), `\n### ${item}: Sums\n\nStatus: Ready.\n`);
      return sh('sh', [SCRIPT, '-c', `Read ${item} on main.`, item, 'fix: Sums'], { cwd: dir, env }).then(() => 'claimed', (error: { stderr: string }) => error.stderr);
    };
    const [mentioned, first, second] = await Promise.all(['K-20', 'K-21', 'K-22'].map(claim));
    assert.equal(mentioned, 'claimed');
    assert.match(first!, /K-21 is already claimed by an open pull request:\n#2 fix: Add up the sums/);
    assert.match(second!, /K-22 is already claimed by an open pull request:\n#3 feat: Show the sums/);
  });

  test('an item with a row in docs/roadmap-done.md is refused, though its entry is still in docs/roadmap.md (K-158)', async () => {
    const dir = path.join(root, 'done');
    await sh('git', ['clone', '-q', origin, dir]);
    await fs.appendFile(path.join(dir, 'docs/roadmap.md'), '\n### K-3: Sums add up\n\nStatus: In review.\n');
    await fs.appendFile(path.join(dir, 'docs/roadmap-done.md'), '| K-3: Sums add up | #2 |\n');
    const run = await sh('sh', [SCRIPT, '-c', 'Read K-3 on main.', 'K-3', 'fix: Add up the sums'], { cwd: dir, env: { ...process.env, ...ALICE } }).then(() => ({ code: 0, stderr: '' }), (error: { code: number; stderr: string }) => error);
    assert.equal(run.code, 1, run.stderr);
    assert.match(run.stderr, /K-3 is in the Done table of docs\/roadmap-done\.md/);
  });
});
