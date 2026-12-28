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

const FAKE_GH = `#!/bin/sh
if [ "$1 $2" = "pr list" ]; then
  : > "$FAKE_GH_DIR/listed-$$"
  n=0
  while [ "$(ls "$FAKE_GH_DIR" | grep -c '^listed-')" -lt 2 ] && [ $n -lt 100 ]; do sleep 0.1; n=$((n + 1)); done
  : # the script's --jq filter prints nothing for no pull request
elif [ "$1 $2" = "pr create" ]; then
  echo "https://github.com/acme/app/pull/1"
fi
`;

const OLD_CLAIM_GH = `#!/bin/sh
[ "$1 $2" = "pr list" ] || exit 0
limit=30
while [ $# -gt 0 ]; do [ "$1" = --limit ] && limit=$2; shift; done
if [ "$limit" -gt 30 ]; then echo '#1 fix: Totals are off (K-14)'; fi
`;

const LISTED_PULLS = [
  { number: 1, title: 'docs(roadmap): Correct two entries', body: 'This claims no item. K-20 now says how to reproduce it.' },
  { number: 2, title: 'fix: Add up the sums', body: 'Claims K-21. Checked 2026-12-25: K-20 is another bug.' },
  { number: 3, title: 'feat: Show the sums', body: 'Stacked on #2. Claims R-16 and K-22.' },
];
const LISTED_GH = `#!/bin/sh
[ "$1 $2" = "pr list" ] || exit 0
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
    const claim = (name: string) => new Keep({ dataDir: path.join(root, `data-${name}`) }).claim('acme/app', 'K-7', `agent/k-7-${name}`, tip, undefined, `id-${name}`);
    await Promise.all(['a', 'b'].map((name) => new Keep({ dataDir: path.join(root, `data-${name}`) }).fetch('acme/app')));
    const results = await Promise.allSettled([claim('a'), claim('b')]);
    assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    const lost = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')!;
    const winner = results[0]!.status === 'fulfilled' ? 'a' : 'b';
    assert.match(String(lost.reason), new RegExp(`K-7 is already claimed: Claim K-7 for agent/k-7-${winner}`));
    const keep = new Keep({ dataDir: path.join(root, `data-${winner}`) });
    await keep.release('acme/app', 'K-7', 'id-other');
    assert.deepEqual([await keep.ownsClaim('acme/app', 'K-7', 'id-other'), await keep.ownsClaim('acme/app', 'K-7', `id-${winner}`)], [false, true]);
    assert.equal(await sh('git', ['--git-dir', origin, 'tag', '-l', 'claim/K-7']).then((r) => r.stdout.trim()), 'claim/K-7', "another agent's claim stays");
    await keep.release('acme/app', 'K-7', `id-${winner}`);
    await keep.release('acme/app', 'K-7', `id-${winner}`);
    assert.equal(await sh('git', ['--git-dir', origin, 'tag', '-l', 'claim/K-7']).then((r) => r.stdout.trim()), '');
    await claim('b');
  });

  test('two agents that claim one card in the same second, for branches of one name, do not both get it (K-511)', async () => {
    const tip = await sh('git', ['--git-dir', origin, 'rev-parse', 'main']).then((r) => r.stdout.trim());
    const keeps = ['twin-a', 'twin-b'].map((name) => new Keep({ dataDir: path.join(root, `data-${name}`) }));
    for (const keep of keeps) await keep.fetch('acme/app');
    const at = process.env.GIT_COMMITTER_DATE;
    process.env.GIT_COMMITTER_DATE = process.env.GIT_AUTHOR_DATE = '2026-01-01T00:00:00Z';
    try {
      await keeps[0]!.claim('acme/app', 'K-9', 'agent/k-9-sums', tip);
      await assert.rejects(keeps[1]!.claim('acme/app', 'K-9', 'agent/k-9-sums', tip), /K-9 is already claimed/);
    } finally {
      delete process.env.GIT_AUTHOR_DATE;
      if (at === undefined) delete process.env.GIT_COMMITTER_DATE;
      else process.env.GIT_COMMITTER_DATE = at;
    }
  });

  test('an agent takes a card over from a claim whose pull request closed, and never from one that is open or cannot be checked (K-466)', async () => {
    const tip = await sh('git', ['--git-dir', origin, 'rev-parse', 'main']).then((r) => r.stdout.trim());
    const keep = new Keep({ dataDir: path.join(root, 'data-over') });
    await keep.fetch('acme/app');
    const holder = () => sh('git', ['--git-dir', origin, 'log', '-1', '--format=%s', 'refs/tags/claim/K-8']).then((r) => r.stdout.trim());
    await keep.claim('acme/app', 'K-8', 'agent/k-8-first', tip);
    const asked: string[] = [];
    await assert.rejects(keep.claim('acme/app', 'K-8', 'agent/k-8-second', tip, async (branch) => (asked.push(branch), false)), /K-8 is already claimed: Claim K-8 for agent\/k-8-first/);
    await assert.rejects(keep.claim('acme/app', 'K-8', 'agent/k-8-second', tip, () => Promise.reject(new Error('GitHub is away.'))), /K-8 is already claimed/);
    assert.deepEqual([asked, await holder()], [['agent/k-8-first'], 'Claim K-8 for agent/k-8-first']);
    const both = await Promise.allSettled(['second', 'third'].map((name) => new Keep({ dataDir: path.join(root, `data-over-${name}`) }).fetch('acme/app').then(() => new Keep({ dataDir: path.join(root, `data-over-${name}`) }).claim('acme/app', 'K-8', `agent/k-8-${name}`, tip, async (branch) => branch === 'agent/k-8-first'))));
    assert.deepEqual(both.map((r) => r.status).sort(), ['fulfilled', 'rejected'], 'one of two takes it over');
    assert.equal(await holder(), `Claim K-8 for agent/k-8-${both[0]!.status === 'fulfilled' ? 'second' : 'third'}`);
  });

  test('an older open pull request that names the item refuses the claim, past the 30 that gh lists by default', async () => {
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
