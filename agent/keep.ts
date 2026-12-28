import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export const MAX_BUNDLE = 512 * 1024 * 1024;
const AGENT = { GIT_AUTHOR_NAME: 'WebChat agent', GIT_AUTHOR_EMAIL: 'agent@webchat.invalid', GIT_COMMITTER_NAME: 'WebChat agent', GIT_COMMITTER_EMAIL: 'agent@webchat.invalid' };

export const repoHome = (dataDir: string, repo: string) => path.join(dataDir, 'repos', repo.replace('/', '__'));

export const sha256 = (file: string) =>
  new Promise<string>((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(file).on('data', (chunk) => hash.update(chunk)).on('error', reject).on('end', () => resolve(hash.digest('hex')));
  });

async function packStart(file: string) {
  const handle = await fs.open(file);
  try {
    let header = Buffer.alloc(0);
    for (;;) {
      const { bytesRead, buffer } = await handle.read({ buffer: Buffer.alloc(65536), position: header.length });
      if (!bytesRead) throw new Error('The work holds no objects.');
      header = Buffer.concat([header, buffer.subarray(0, bytesRead)]);
      const end = header.indexOf('\n\n');
      if (end >= 0) return end + 2;
    }
  } finally {
    await handle.close();
  }
}

export class NoCommits extends Error {
  constructor(repo: string) {
    super(`${repo} has no commit on its default branch on GitHub yet. Push a first one, then ask again.`);
  }
}

export interface KeepOptions {
  dataDir: string;
  gh?: string;
  maxBundle?: number;
}

export class Keep {
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(private readonly options: KeepOptions) {}

  private dir(repo: string) {
    return path.join(repoHome(this.options.dataDir, repo), 'git');
  }

  private locked<T>(repo: string, work: () => Promise<T>) {
    const key = repo.toLowerCase();
    const next = (this.queues.get(key) ?? Promise.resolve()).then(work, work);
    this.queues.set(key, next.catch(() => undefined));
    return next;
  }

  private async git(repo: string, args: string[], { input, env }: { input?: string | NodeJS.ReadableStream; env?: NodeJS.ProcessEnv } = {}) {
    const helper = `!${this.options.gh ?? 'gh'} auth git-credential`;
    const run = exec('git', ['--git-dir', this.dir(repo), '-c', 'core.hooksPath=/dev/null', '-c', 'credential.helper=', '-c', `credential.https://github.com.helper=${helper}`, ...args], {
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...env },
      maxBuffer: 32 * 1024 * 1024,
    });
    if (typeof input === 'string') run.child.stdin!.end(input);
    else if (input) input.pipe(run.child.stdin!).on('error', () => {});
    return (await run).stdout.trim();
  }

  private can(repo: string, args: string[]) {
    return this.git(repo, args).then(() => true, () => false);
  }

  fetch(repo: string) {
    return this.locked(repo, async () => {
      if (!existsSync(path.join(this.dir(repo), 'HEAD'))) {
        await fs.mkdir(this.dir(repo), { recursive: true, mode: 0o700 });
        await exec('git', ['init', '-q', '--bare', '--template=', this.dir(repo)]);
        await this.git(repo, ['remote', 'add', 'origin', `https://github.com/${repo}.git`]);
      }
      await this.git(repo, ['fetch', '-q', '--prune', 'origin']);
      await this.can(repo, ['remote', 'set-head', 'origin', '--auto']);
      const ref = await this.head(repo);
      const tip = await this.git(repo, ['rev-parse', '-q', '--verify', `refs/remotes/${ref}`]).catch(() => {
        throw new NoCommits(repo);
      });
      return { ref, tip };
    });
  }

  private head(repo: string) {
    return this.git(repo, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).catch(() => 'origin/main');
  }

  private async known(repo: string, base: string) {
    return `refs/remotes/${(await this.can(repo, ['rev-parse', '-q', '--verify', `refs/remotes/${base}`])) ? base : await this.head(repo)}`;
  }

  branches(repo: string) {
    return this.locked(repo, async () => {
      const refs = (await this.git(repo, ['for-each-ref', '--format=%(refname)', 'refs/heads/agent', 'refs/remotes/origin/agent'])).split('\n').filter(Boolean);
      return [...new Set(refs.map((r) => r.replace(/^refs\/(heads|remotes\/origin)\//, '')))];
    });
  }

  baseBundle(repo: string, file: string, ref: string, since?: string) {
    return this.locked(repo, async () => {
      const create = (...exclude: string[]) => this.git(repo, ['bundle', 'create', '-q', file, `refs/remotes/${ref}`, ...exclude]);
      await (since ? create(`^${since}`).catch(() => create()) : create());
      return this.git(repo, ['rev-parse', `refs/remotes/${ref}`]);
    });
  }

  acceptBundle(repo: string, file: string, { branch, since, reported }: { branch: string; since: string; reported?: { bytes: number; sha256: string } }) {
    return this.locked(repo, async () => {
      const ref = `refs/heads/${branch}`;
      const { size } = await fs.stat(file);
      if (size > (this.options.maxBundle ?? MAX_BUNDLE)) throw new Error('The work is too large to push.');
      if (reported && (reported.bytes !== size || reported.sha256 !== (await sha256(file)))) throw new Error('The work changed on its way here.');
      if (!branch.startsWith('agent/') || !(await this.can(repo, ['check-ref-format', ref]))) throw new Error(`${branch} is no branch an agent may push.`);
      const heads = (await this.git(repo, ['bundle', 'list-heads', file])).split('\n').map((l) => l.split(' '));
      if (heads.length !== 1 || heads[0]![1] !== ref) throw new Error(`The work holds more than ${ref}, or another branch than it.`);
      const head = heads[0]![0]!;
      await this.git(repo, ['bundle', 'verify', '-q', file]);
      // The bundle's pack is indexed here, not fetched: git before 2.46 ignores transfer.fsckObjects
      // for a fetch from a bundle, while `--strict` fscks its objects and their links on every git.
      await this.git(repo, ['index-pack', '--stdin', '--fix-thin', '--strict'], { input: createReadStream(file, { start: await packStart(file) }) });
      const old = await this.git(repo, ['rev-parse', '--verify', '-q', ref]).catch(() => '');
      if (!(await this.can(repo, ['merge-base', '--is-ancestor', since, head]))) throw new Error(`The work does not start from ${since}.`);
      if (old && !(await this.can(repo, ['merge-base', '--is-ancestor', old, head]))) throw new Error(`The work would drop commits of ${branch}.`);
      return head;
    });
  }

  updates(repo: string, head: string, next: string, base: string) {
    return this.locked(repo, async () => {
      const [, first, second, ...more] = (await this.git(repo, ['rev-list', '--parents', '-n', '1', next])).split(' ');
      if (first !== head || !second || more.length || !(await this.can(repo, ['merge-base', '--is-ancestor', second, await this.known(repo, base)]))) return false;
      const tree = await this.git(repo, ['merge-tree', '--write-tree', head, second]).catch(() => '');
      return tree.split('\n')[0] === (await this.git(repo, ['rev-parse', `${next}^{tree}`]));
    });
  }

  changed(repo: string, base: string, head: string) {
    return this.locked(repo, async () => {
      const out = await this.git(repo, ['diff', '--name-only', '--no-renames', '-z', `${await this.known(repo, base)}...${head}`]);
      return out.split('\0').filter(Boolean);
    });
  }

  holds(repo: string, tip: string, paths: string[]) {
    if (!paths.length) return Promise.resolve([]);
    return this.locked(repo, async () => {
      const out = (await this.git(repo, ['cat-file', '--batch-check'], { input: paths.map((p) => `${tip}:${p}\n`).join('') })).split('\n');
      return paths.filter((_, i) => !out[i]?.endsWith(' missing'));
    });
  }

  /** Whether GitHub's branch holds commits that `head` lacks. */
  foreign(repo: string, branch: string, head: string) {
    return this.locked(repo, async () => {
      const theirs = (await this.git(repo, ['ls-remote', 'origin', `refs/heads/${branch}`])).split('\t')[0];
      return !!theirs && !(await this.can(repo, ['merge-base', '--is-ancestor', theirs, head]));
    });
  }

  push(repo: string, branch: string, head: string) {
    return this.locked(repo, async () => {
      await this.git(repo, ['push', '-q', 'origin', `${head}:refs/heads/${branch}`]);
      await this.git(repo, ['update-ref', `refs/heads/${branch}`, head]);
    });
  }

  restack(repo: string, branch: string, head: string, tip: string, base: string) {
    return this.locked(repo, async () => {
      const onto = await this.known(repo, base);
      const since = await this.git(repo, ['merge-base', head, tip]);
      const tree = (await this.git(repo, ['merge-tree', '--write-tree', `--merge-base=${since}`, onto, head]).catch(() => '')).split('\n')[0];
      if (!tree) return;
      const next = await this.git(repo, ['commit-tree', tree, '-p', head, '-p', onto, '-m', `Merge ${base} into ${branch} after its parent landed`], { env: AGENT });
      await this.git(repo, ['push', '-q', 'origin', `${next}:refs/heads/${branch}`]);
      await this.git(repo, ['update-ref', `refs/heads/${branch}`, next]);
      return next;
    });
  }

  claim(repo: string, card: string, branch: string, tip: string, isOver: (branch: string, at: number) => Promise<boolean> = async () => false, id: string = randomUUID()) {
    return this.locked(repo, async () => {
      if (!/^[RKQ]-\d+$/.test(card)) throw new Error(`${card} is no card an agent may claim.`);
      const ref = `refs/tags/claim/${card}`;
      const mark = await this.git(repo, ['commit-tree', `${tip}^{tree}`, '-p', tip, '-m', `Claim ${card} for ${branch}`, '-m', id], { env: AGENT });
      await this.git(repo, ['push', '-q', 'origin', `${mark}:${ref}`]).catch(async (error: unknown) => {
        const tag = await this.git(repo, ['fetch', '-q', 'origin', ref]).then(() => this.git(repo, ['log', '-1', '--format=%H%n%ct%n%s', 'FETCH_HEAD']), () => '');
        if (!tag) throw error;
        const [held, at, first] = tag.split('\n') as [string, string, string];
        const holder = / for (\S+)$/.exec(first)?.[1];
        const over = !!holder && (await isOver(holder, Number(at) * 1000).catch(() => false));
        if (over && (await this.can(repo, ['push', '-q', `--force-with-lease=${ref}:${held}`, 'origin', `${mark}:${ref}`]))) return;
        throw new Error(`${card} is already claimed: ${first}. Pick another card, or ask whoever opened it.`);
      });
    });
  }

  /** The commit of the card's tag on GitHub, when it is the claim `id`. */
  private async claimed(repo: string, card: string, id: string) {
    const ref = `refs/tags/claim/${card}`;
    if (!(await this.git(repo, ['ls-remote', 'origin', ref]))) return;
    await this.git(repo, ['fetch', '-q', 'origin', ref]);
    const [held, ...message] = (await this.git(repo, ['log', '-1', '--format=%H%n%B', 'FETCH_HEAD'])).split('\n');
    return message.includes(id) ? held : undefined;
  }

  ownsClaim(repo: string, card: string, id: string) {
    return this.locked(repo, async () => !!(await this.claimed(repo, card, id)));
  }

  release(repo: string, card: string, id: string) {
    return this.locked(repo, async () => {
      const ref = `refs/tags/claim/${card}`;
      const held = await this.claimed(repo, card, id);
      if (held) await this.git(repo, ['push', '-q', `--force-with-lease=${ref}:${held}`, 'origin', `:${ref}`]);
    });
  }
}
