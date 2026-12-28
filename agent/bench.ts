import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { isRepoName, LIMITS, SKILL_NAME, type PermissionMode, type SessionAboutDTO, type SessionEventDTO, type SetupChoice, type TerminalSessionDTO } from '../shared/types.ts';
import { Lab } from './browser.ts';
import { skillDescription } from '../shared/context.ts';
import type { MessageContent } from '../shared/e2ee.ts';
import { openFolder } from './folder.ts';
import { secretDirs, type Ask, type Harness, type Later, type Reply, type Turn, type UsageNote } from './harness.ts';
import { sha256 } from './keep.ts';
import { SHOT } from './permits.ts';
import { folderTaken } from './pluginFiles.ts';
import { judge, OUTSIDE, real, within } from './rulebook.ts';
import { endLeft, type Quiet } from './runner.ts';
import { WALLED } from './wall.ts';

const exec = promisify(execFile);

const NO_HOOKS = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'submodule.recurse=false', '-c', 'fetch.recurseSubmodules=false'];
// To see what changed inside a submodule, Git starts the programs that the submodule's own configuration names. `ignore`
// in a .gitmodules file overrides diff.ignoreSubmodules, but not this option.
const SHUT = '--ignore-submodules=dirty';
export const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const DIFF = ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-color', '--no-relative', SHUT, '--submodule=short'];
const LOOK_MS = 30_000;
// Git before 2.45 knows no GIT_NO_LAZY_FETCH, but fetches over no protocol that GIT_ALLOW_PROTOCOL leaves out.
const NO_FETCH = { GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' };

export interface HarnessInfo {
  name: string;
  path?: string;
  version?: string;
  signedIn?: boolean;
  subscription?: boolean;
  offers: ReturnType<Harness['offers']>;
  asks: boolean;
  warning?: string;
  commits: boolean;
}

export interface Folder {
  repo: string;
  dir: string;
  origin: string;
}

export interface Permit {
  ask: (ask: Ask) => Promise<Reply>;
  shot?: (png: Uint8Array<ArrayBuffer>, caption: string) => Promise<string>;
  quiet: Quiet;
  done: () => void;
}

export const ASTRAY = 'The work is not on';

export const NO_OLD_VERSION = 'The old version of this file is not on this machine, so I cannot show what changed in it.';

export const NO_RUNNER = 'Your machine has not started the part of this agent that works in your folders, so the agent shows offline. It comes back when you log in.';

export class PrerequisitesMissing extends Error {
  constructor() {
    super('The folder lacks the commits the bundle builds on.');
  }
}

export interface Bench {
  harnesses(): Promise<HarnessInfo[]>;
  refusal(harness: string): Promise<string | undefined>;
  models(harness: string): Promise<Pick<HarnessInfo['offers'], 'models' | 'efforts'>>;
  apply(choice: SetupChoice): Promise<void>;
  ownerSetup(): Promise<{ claudeMd: boolean; skills: Array<{ name: string; description: string }> }>;
  folders(marks: Array<{ repo: string; dir: string }>): Promise<Folder[]>;
  checkout(dir: string): Promise<{ exists: boolean; repo: string | null }>;
  pickFolder(prompt?: string): Promise<string | null>;
  take(dir: string, file: string, base: string, other?: boolean): Promise<void>;
  clone(dir: string, repo: string, file: string, base: string): Promise<void>;
  prepare(job: { dir: string; slug: string; taken: string[]; tip: string; like?: { worktree: string; branch: string } }): Promise<{ branch: string; worktree: string; alike?: true }>;
  reopen(job: { dir: string; worktree: string; branch: string; to?: string }): Promise<void>;
  retire(job: { worktree: string; branch: string; tip: string }): Promise<'worktree' | 'branch' | undefined>;
  commit(job: { worktree: string; message: string; allowEmpty?: true; leftovers?: true }): Promise<string>;
  bundle(job: { worktree: string; branch: string; since: string; file: string }): Promise<{ head: string; bytes: number; sha256: string } | undefined>;
  scratch(job: { scratch?: string; dir?: string; base?: string; tip?: string; fetched?: string }): Promise<{ scratch: string; fetched?: string }>;
  drop(scratch: string): Promise<void>;
  turn(turn: TurnJob, options: { signal: AbortSignal; progress?: (sentence: string) => void; events?: (event: SessionEventDTO) => void; about?: (about: SessionAboutDTO) => void; compacted?: () => void; point?: (at: string) => void; reminded?: () => void; text?: (text: string, thinking?: boolean) => void; later?: (note: Later) => void; permit?: () => Permit | undefined }): Promise<{ answer: unknown; applied: { claudeMd: boolean; skills: string[]; noAttribution: boolean; own?: string[] } }>;
  steer(harness: string, session: string, text: string): Promise<void>;
  end(session?: string): Promise<void>;
  sessions(harness: string, dir: string): Promise<TerminalSessionDTO[]>;
  changes(dir: string): Promise<{ branch: string; files: string[] }>;
  changeList(dir: string, to: string): Promise<MessageContent['changeList']>;
  patch(dir: string, to: string, file: string): Promise<MessageContent['patch']>;
  files(dir: string): Promise<string[]>;
  metered?: (harness: string, note: UsageNote) => void;
}

export interface TurnJob {
  harness: string;
  cwd: string;
  also?: string[];
  context?: Turn['context'];
  session: string;
  resume: Turn['resume'];
  fork?: Turn['fork'];
  message: string;
  schema: object;
  schemas: object[];
  setup: SetupChoice;
  own?: boolean;
  talk?: boolean;
  bot?: { folder?: string; web?: boolean };
  model?: string;
  effort?: string;
  mode?: PermissionMode;
  reminders?: number;
}

export const worktreeGit = async (worktree: string, ...args: string[]) => (await worktreeGitRaw(worktree, ...args)).trim();

async function worktreeAt(worktree: string) {
  const checkout = await fs.readFile(`${worktree}.checkout`, 'utf8').catch(() => path.resolve(worktree, '..', '..', '..'));
  const common = path.resolve(checkout, (await exec('git', ['-C', checkout, 'rev-parse', '--git-common-dir'])).stdout.trim());
  const dotGit = path.join(await fs.realpath(worktree), '.git');
  const admins = path.join(common, 'worktrees');
  let gitDir: string | undefined;
  for (const name of await fs.readdir(admins)) {
    const pointer = await fs.readFile(path.join(admins, name, 'gitdir'), 'utf8').catch(() => '');
    const target = path.resolve(admins, name, pointer.trim());
    if (pointer && path.join(await fs.realpath(path.dirname(target)).catch(() => ''), '.git') === dotGit) {
      gitDir = path.join(admins, name);
      break;
    }
  }
  if (!gitDir) throw new Error(`${worktree} is no worktree of ${checkout}.`);
  return [`--git-dir=${gitDir}`, `--work-tree=${worktree}`];
}

export const UNMERGED = 'The work still has merge conflicts in';

const worktreeGitRaw = async (worktree: string, ...args: string[]) => (await exec('git', [...(await worktreeAt(worktree)), ...NO_HOOKS, ...args], { maxBuffer: 64 << 20 })).stdout;

async function submodulesOf(worktree: string) {
  const rows = (await worktreeGitRaw(worktree, 'ls-files', '--stage', '-z')).split('\0');
  return new Set(rows.filter((row) => row.startsWith('160000 ')).map((row) => row.slice(row.indexOf('\t') + 1)));
}

async function underLink(root: string, file: string) {
  for (let dir = path.dirname(file); dir !== '.'; dir = path.dirname(dir)) if (await fs.lstat(path.join(root, dir)).then((s) => s.isSymbolicLink(), () => false)) return true;
  return false;
}

async function copyChanges(from: string, to: string, head: string) {
  const list = async (...args: string[]) => (await worktreeGitRaw(from, ...args)).split('\0').filter(Boolean);
  const untracked = await list('ls-files', '-z', '--others', '--exclude-standard');
  const submodules = await submodulesOf(from);
  const files = [...(await list('diff-index', SHUT, '-z', '--name-only', head)), ...untracked].filter((file) => !submodules.has(file));
  for (const file of files) await fs.rm(path.join(to, file), { recursive: true, force: true });
  for (const file of files) {
    if (await underLink(from, file)) continue;
    await fs.cp(path.join(from, file), path.join(to, file), { recursive: file.endsWith('/'), verbatimSymlinks: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'EACCES' || error.code === 'EPERM') throw new Error(`I could not read \`${file}\` in the copy that the chat you forked works in, so I made no copy of it.`);
      if (!['ENOENT', 'ENOTDIR', 'ERR_FS_EISDIR'].includes(error.code!)) throw error;
    });
  }
}

function addedText(mode: string, text: string) {
  if (text.slice(0, 8000).includes('\0')) return { text: `new file mode ${mode}\nBinary files differ` };
  const rows = text.split('\n');
  const ends = rows.at(-1) === '';
  if (ends) rows.pop();
  const hunk = rows.length ? [`@@ -0,0 +1,${rows.length} @@`, ...rows.map((row) => `+${row}`), ...(ends ? [] : ['\\ No newline at end of file'])] : [];
  return { text: [`new file mode ${mode}`, ...hunk].join('\n'), added: rows.length };
}

// git diff --no-index follows a link to a folder, so a file that Git does not know is read here.
async function newFile(file: string): Promise<{ text: string; added?: number }> {
  const target = await fs.readlink(file).catch(() => undefined);
  if (target !== undefined) return addedText('120000', target);
  const handle = await fs.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) return { text: '' };
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(Math.min(stat.size, 1 << 20) || 1));
    const { text, added } = addedText(stat.mode & 0o100 ? '100755' : '100644', buffer.subarray(0, bytesRead).toString());
    return { text, ...(bytesRead >= stat.size && { added }) };
  } finally {
    await handle.close();
  }
}

const originUrl = (dir: string) => exec('git', ['-C', dir, 'config', '--get', 'remote.origin.url']).then((r) => r.stdout.trim(), () => '');

function repoOfUrl(url: string) {
  const name = /github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(url)?.[1];
  return name && isRepoName(name) ? name : null;
}

export class LocalBench implements Bench {
  metered?: Bench['metered'];
  private list: Harness[];
  private choice?: SetupChoice;
  private labs = new Map<string, Promise<Lab | undefined>>();
  private prepared: Promise<unknown> = Promise.resolve();

  constructor(harnesses: Harness[], private readonly find?: () => Promise<Harness[]>, private readonly dataDir = '', private readonly worktrees = path.join(path.dirname(dataDir), 'worktrees')) {
    this.list = harnesses;
    this.listen(harnesses);
  }

  private listen(harnesses: Harness[]) {
    for (const h of harnesses) h.meter?.((note) => this.metered?.(h.name, note));
  }

  private harness(name: string) {
    const harness = this.list.find((h) => h.name === name);
    if (!harness) throw new Error(`I have no ${name} on this machine.`);
    return harness;
  }

  async harnesses() {
    if (this.find) {
      const next = await this.find();
      const fresh = next.filter((h) => !this.list.includes(h));
      this.list = next;
      this.listen(fresh);
      if (this.choice) await Promise.all(fresh.map((h) => h.apply(this.choice!)));
    }
    return Promise.all(
      this.list.map(async (h): Promise<HarnessInfo> => {
        const warning = await h.warning?.();
        return { name: h.name, ...(await h.found()), offers: h.offers(), asks: h.asks, commits: h.commits !== false, ...(warning && { warning }) };
      }),
    );
  }

  refusal(harness: string) {
    return this.harness(harness).refusal();
  }

  async models(harness: string) {
    const { models, efforts } = this.harness(harness).offers();
    return { models, efforts };
  }

  async apply(choice: SetupChoice) {
    this.choice = choice;
    await Promise.all(this.list.map((h) => h.apply(choice)));
  }

  async ownerSetup() {
    const { instructions, skills: dir } = this.list[0]!.offers();
    const names = (dir ? await fs.readdir(dir).catch(() => [] as string[]) : []).filter((name) => SKILL_NAME.test(name)).sort();
    const skills: Array<{ name: string; description: string }> = [];
    for (const name of names.slice(0, LIMITS.setupSkills)) {
      const text = await fs.readFile(path.join(dir!, name, 'SKILL.md'), 'utf8').catch(() => undefined);
      if (text === undefined) continue;
      skills.push({ name, description: skillDescription(text) });
    }
    return { claudeMd: !!instructions && existsSync(instructions), skills };
  }

  async folders(marks: Array<{ repo: string; dir: string }>) {
    const found = await Promise.all(
      marks.map(async ({ repo: named, dir }): Promise<Folder | null> => {
        const origin = dir && (await originUrl(dir));
        const repo = repoOfUrl(origin);
        return repo?.toLowerCase() === named.toLowerCase() ? { repo, dir, origin } : null;
      }),
    );
    return found.filter((f) => f !== null);
  }

  async checkout(dir: string) {
    return { exists: existsSync(dir), repo: repoOfUrl(await originUrl(dir)) };
  }

  async pickFolder(prompt = 'Choose a folder for your WebChat agent') {
    // `activate` brings the window to the front, as a background service opens it behind other windows.
    const [command, args] = process.platform === 'darwin' ? ['osascript', ['-e', 'activate', '-e', `POSIX path of (choose folder with prompt "${prompt.replace(/["\\\p{Cc}]/gu, '')}")`]] : ['zenity', ['--file-selection', '--directory', `--title=${prompt}`]];
    try {
      return path.resolve((await exec(command, args)).stdout.trim());
    } catch (error) {
      const { code, stderr = '' } = error as { code?: unknown; stderr?: string };
      // osascript says -128 on Cancel, zenity exits with 1.
      if (/-128/.test(stderr) || (process.platform !== 'darwin' && code === 1)) return null;
      throw error;
    }
  }

  async take(dir: string, file: string, base: string, other = false) {
    const git = (...args: string[]) => exec('git', ['-C', dir, ...NO_HOOKS, ...args]);
    await git('bundle', 'verify', file).catch((error: { stderr?: string }) => {
      throw /prerequisite/i.test(error.stderr ?? '') ? new PrerequisitesMissing() : error;
    });
    await git('fetch', '-q', file, `+refs/remotes/${base}:refs/remotes/${base}`);
    if (!other) await git('symbolic-ref', 'refs/remotes/origin/HEAD', `refs/remotes/${base}`);
  }

  async clone(dir: string, repo: string, file: string, base: string) {
    const git = (...args: string[]) => exec('git', ['-C', dir, ...NO_HOOKS, ...args]);
    const branch = base.replace(/^origin\//, '');
    await fs.mkdir(path.dirname(dir), { recursive: true });
    await fs.mkdir(dir).catch((error: NodeJS.ErrnoException) => {
      throw error.code === 'EEXIST' ? new Error(folderTaken(dir)) : error;
    });
    try {
      await exec('git', ['init', '-q', '-b', branch, '--template=', dir]);
      await git('remote', 'add', 'origin', `https://github.com/${repo}.git`);
      await this.take(dir, file, base);
      await git('checkout', '-q', '-B', branch, base);
    } catch (error) {
      await fs.rm(dir, { recursive: true, force: true });
      throw error;
    }
  }

  prepare({ dir, slug, taken, tip, like }: Parameters<Bench['prepare']>[0]) {
    const made = this.prepared.then(async () => {
      const git = (...args: string[]) => exec('git', ['-C', dir, ...NO_HOOKS, ...args]);
      let branch = `agent/${slug}`;
      for (let n = 2; taken.includes(branch) || (await git('show-ref', '--quiet', `refs/heads/${branch}`).then(() => true, () => false)); n++) branch = `agent/${slug}-${n}`;
      const worktree = path.join(this.worktrees, `${slug}-${Date.now().toString(36)}`);
      await fs.mkdir(this.worktrees, { recursive: true });
      await fs.writeFile(`${worktree}.checkout`, dir);
      const there = !!like && existsSync(like.worktree);
      const start = there ? await worktreeGit(like.worktree, 'rev-parse', 'HEAD') : like && (await git('rev-parse', '-q', '--verify', `refs/heads/${like.branch}`).then((r) => r.stdout.trim(), () => undefined));
      try {
        await git('worktree', 'add', '-q', '-b', branch, worktree, start ?? tip);
        if (there) await copyChanges(like.worktree, worktree, start!);
      } catch (error) {
        await git('worktree', 'remove', '--force', worktree).catch(() => undefined);
        await git('update-ref', '-d', `refs/heads/${branch}`, start ?? tip).catch(() => undefined);
        await fs.rm(`${worktree}.checkout`, { force: true });
        throw error;
      }
      return { branch, worktree, ...(start && { alike: true as const }) };
    });
    this.prepared = made.catch(() => undefined);
    return made;
  }

  async reopen({ dir, worktree, branch, to }: { dir: string; worktree: string; branch: string; to?: string }) {
    if (!existsSync(worktree)) {
      const git = (...args: string[]) => exec('git', ['-C', dir, ...NO_HOOKS, 'worktree', ...args]);
      // Git keeps the entry of a worktree whose folder was deleted, and adds none at its path until the entry is gone.
      await git('remove', worktree).catch(() => undefined);
      await git('add', '-q', worktree, branch);
      await fs.writeFile(`${worktree}.checkout`, dir);
    } else if (!existsSync(await fs.readFile(`${worktree}.checkout`, 'utf8').catch(() => dir))) {
      await exec('git', ['-C', dir, ...NO_HOOKS, 'worktree', 'repair', worktree]);
      await fs.writeFile(`${worktree}.checkout`, dir);
    }
    if (to === undefined) return;
    if (!SHA.test(to)) throw new Error(`${to} is no commit.`);
    await worktreeGit(worktree, 'merge', '-q', '--ff-only', to);
  }

  async retire({ worktree, branch, tip }: { worktree: string; branch: string; tip: string }) {
    const dir = await fs.readFile(`${worktree}.checkout`, 'utf8');
    const git = (...args: string[]) => exec('git', ['-C', dir, ...NO_HOOKS, ...args]).then((r) => r.stdout.trim());
    if ((await worktreeGit(worktree, 'rev-parse', '--symbolic-full-name', 'HEAD')) !== `refs/heads/${branch}` || (await worktreeGit(worktree, 'status', SHUT, '--porcelain', '--untracked-files=all'))) return 'worktree' as const;
    for (const submodule of await submodulesOf(worktree)) if (existsSync(path.join(worktree, submodule, '.git'))) throw new Error(`${submodule} is a submodule, and I do not look inside.`);
    const commits = await git('rev-list', '--count', `${tip}..refs/heads/${branch}`);
    await git('worktree', 'remove', worktree);
    await fs.rm(`${worktree}.checkout`);
    if (commits !== '0') return 'branch' as const;
    await git('branch', '-q', '-D', branch);
  }

  async commit({ worktree, message, allowEmpty, leftovers }: { worktree: string; message: string; allowEmpty?: true; leftovers?: true }) {
    const git = (...args: string[]) => worktreeGit(worktree, ...args);
    if (allowEmpty) await git('commit', '-q', '--allow-empty', '-m', message);
    if (leftovers) {
      const unmerged = (await worktreeGitRaw(worktree, 'diff', SHUT, '--name-only', '--diff-filter=U', '-z')).split('\0').filter(Boolean);
      const marked = [];
      for (const file of unmerged) if (/^<{7} [^]*^>{7} /m.test(await fs.readFile(path.join(worktree, file), 'utf8').catch(() => ''))) marked.push(file);
      if (marked.length) throw new Error(`${UNMERGED} ${marked.join(', ')}.`);
      const status = await worktreeGitRaw(worktree, 'status', SHUT, '--porcelain', '-z', '--no-renames', '--untracked-files=all');
      const all = status.split('\0').filter(Boolean).map((entry) => entry.slice(3));
      const apart = all.find((file) => file.endsWith('/'));
      if (apart) throw new Error(`\`${apart}\` is a Git repository of its own, so a commit would leave its files out. Delete its \`.git\` folder, or name it in \`.gitignore\`.`);
      const submodules = await submodulesOf(worktree);
      const files = all.filter((file) => !submodules.has(file));
      const moved = all.filter((file) => submodules.has(file));
      for (let i = 0; i < files.length; i += 200) await git('--literal-pathspecs', 'add', '--all', '--', ...files.slice(i, i + 200));
      if (moved.length) await git('update-index', '--remove', '--', ...moved);
      if (all.length && (await git('diff', SHUT, '--cached', '--quiet').then(() => false, () => true))) await git('commit', '-q', '-m', message);
    }
    return git('rev-parse', 'HEAD');
  }

  async bundle({ worktree, branch, since, file }: { worktree: string; branch: string; since: string; file: string }) {
    const git = (...args: string[]) => worktreeGit(worktree, ...args);
    if ((await git('symbolic-ref', '--short', 'HEAD').catch(() => '')) !== branch) throw new Error(`${ASTRAY} ${branch}, the branch the worktree started on.`);
    if (!(await git('log', '--oneline', `${since}..HEAD`))) return;
    await git('bundle', 'create', '-q', file, `refs/heads/${branch}`, `^${since}`);
    return { head: await git('rev-parse', 'HEAD'), bytes: (await fs.stat(file)).size, sha256: await sha256(file) };
  }

  async scratch({ scratch, dir, base, tip, fetched }: { scratch?: string; dir?: string; base?: string; tip?: string; fetched?: string }) {
    if (!scratch || !(await fs.lstat(scratch).then((s) => s.isDirectory(), () => false))) {
      scratch = path.join(os.tmpdir(), 'webchat-scratch', randomUUID());
      await fs.mkdir(scratch, { recursive: true });
      fetched = undefined;
    }
    if (dir && tip !== fetched) {
      await fs.rm(path.join(scratch, '.git'), { recursive: true, force: true });
      await exec('git', ['init', '-q', scratch]);
      const git = (...args: string[]) => exec('git', ['-C', scratch, ...NO_HOOKS, ...args]);
      const fetchTip = (...old: string[]) => git('fetch', '-q', '--depth', '1', dir, `refs/remotes/${base}`, ...old);
      if (fetched && (await fetchTip(fetched).then(() => true, () => false))) await git('read-tree', fetched);
      else await fetchTip();
      // Git LFS asks the remote for each file it fills in, and this copy has none.
      await exec('git', ['-C', scratch, ...NO_HOOKS, 'checkout', '-q', '-f', '--detach', 'FETCH_HEAD'], { env: { ...process.env, GIT_LFS_SKIP_SMUDGE: '1' } });
      fetched = tip;
    }
    return { scratch, fetched };
  }

  drop(scratch: string) {
    return fs.rm(scratch, { recursive: true, force: true });
  }

  private async loadSetup(session: string, harness: Harness, choice: SetupChoice) {
    const offer = harness.offers();
    const instructions = choice.claudeMd && offer.instructions && existsSync(offer.instructions) ? offer.instructions : undefined;
    const folder = path.join(os.tmpdir(), 'webchat-skills', session, 'owner', 'skills');
    const skills: string[] = [];
    for (const name of offer.skills ? choice.skills : []) {
      const from = path.join(offer.skills!, name);
      if (!existsSync(path.join(from, 'SKILL.md'))) continue;
      await fs.cp(await fs.realpath(from), path.join(folder, name), { recursive: true, filter: async (file) => !(await fs.lstat(file)).isSymbolicLink() });
      skills.push(name);
    }
    return { instructions, skills: skills.length ? folder : undefined, applied: { claudeMd: !!instructions, skills, noAttribution: choice.noAttribution } };
  }

  private sender(send: Permit['shot'], cwd: string, also: string[] = []): Turn['shot'] {
    const rules = { folders: [cwd, ...also, os.tmpdir(), '/tmp'], secrets: secretDirs(this.dataDir), tools: [] };
    return send && (async (file, caption) => {
      try {
        const found = real(path.resolve(cwd, file));
        const verdict = judge({ kind: 'read', paths: [found] }, rules);
        if (!verdict.allow) return verdict.why === OUTSIDE ? SHOT.outside : verdict.why;
        const stat = await fs.stat(found);
        if (!stat.isFile()) return SHOT.type;
        if (stat.size > LIMITS.fileBytes) return SHOT.size;
        const png = new Uint8Array(await fs.readFile(found));
        const moved = real(found) !== found;
        return moved ? SHOT.outside : await send(png, caption);
      } catch (error) {
        return (error as NodeJS.ErrnoException).code === 'ENOENT' ? SHOT.missing : SHOT.failed;
      }
    });
  }

  async turn({ harness: name, cwd, also, context, session, resume, fork, message, schema, schemas, setup: choice, own, talk, bot, model: picked, effort: wanted, mode, reminders }: TurnJob, { signal, progress, events, about, compacted, point, reminded, text, later, permit }: Parameters<Bench['turn']>[1]) {
    const harness = this.harness(name);
    const model = picked && harness.offers().models?.includes(picked) ? picked : undefined;
    const effort = wanted && harness.offers().efforts?.[model ?? '']?.includes(wanted) ? wanted : undefined;
    const common = { cwd, also, session, resume, fork, message, schema, schemas, model, effort, signal, progress, events, about, compacted, point, reminders, reminded, text, later };
    if (talk || bot) {
      if (talk && !harness.offers().knobs.includes('talk')) throw new Error(`${name} cannot run a talk-only turn.`);
      if (bot && !harness.offers().knobs.includes('bot')) throw new Error(`${name} cannot run a bot.`);
      if ((bot?.folder || bot?.web) && !WALLED) throw new Error('A bot can use tools only on a Mac for now, since only there can I keep it to them. Turn its tools off, and it can talk here.');
      const [keys, folder] = [real(path.dirname(this.dataDir)), bot?.folder && real(bot.folder)];
      if (folder && (within(keys, folder) || within(folder, keys))) throw new Error('A bot cannot read a folder that holds my own keys, such as your whole home folder. Pick another folder for it.');
      const tools = bot && { ...(bot.folder && { folder: openFolder(bot.folder, secretDirs(this.dataDir)) }), ...(bot.web && { web: true }) };
      // Hermes 1.1.1 opens what `@url:` or `@file:` in a prompt names, with no tool call. It leaves a full-width ＠ alone.
      const heard = bot ? message.replace(/(?<![a-z\d])@/gi, '\uff20') : message;
      const answer = await harness.turn({ cwd, session, resume, message: heard, schema, schemas, model, effort, signal, setup: {}, ...(tools ? { bot: tools } : { talk }) });
      return { answer, applied: { claudeMd: false, skills: [], noAttribution: false } };
    }
    if (own) {
      if (!harness.offers().knobs.includes('own')) throw new Error(`${name} cannot run in your own setup.`);
      const asked = permit?.();
      try {
        const answer = await harness.turn({ ...common, ...(context && { context }), setup: {}, own, ...(mode && { mode }), ...(asked && { ask: asked.ask, quiet: asked.quiet, shot: this.sender(asked.shot, cwd, also) }) });
        return { answer, applied: { claudeMd: false, skills: [], noAttribution: false, own: [name] } };
      } finally {
        asked?.done();
      }
    }
    const { instructions, skills, applied } = await this.loadSetup(session, harness, choice);
    const asked = permit?.();
    const roots = [cwd, ...(also ?? []), ...(skills ? [skills] : [])];
    const sandboxed = !!asked && !!(await harness.sandboxed?.());
    if (asked && harness.secrets && !this.labs.has(session)) this.labs.set(session, Lab.open([...harness.secrets, ...secretDirs(this.dataDir)]));
    const lab = asked && (await this.labs.get(session)?.catch((error: unknown) => {
      this.labs.delete(session);
      throw error;
    }));
    const ask = asked && (async (action: Ask): Promise<Reply> => {
      const verdict = judge(action, { folders: roots, secrets: secretDirs(this.dataDir), tools: lab ? ['dev_server'] : [], ports: lab?.ports });
      if (!verdict.allow && !verdict.ask) return { allow: false, message: verdict.why };
      if (verdict.allow && action.kind === 'other') return { allow: true };
      return sandboxed && action.kind === 'execute' ? { allow: true } : asked.ask(action);
    });
    const shot = this.sender(asked?.shot, cwd, also);
    try {
      const answer = await harness.turn({ ...common, setup: { instructions, skills }, ask, quiet: asked?.quiet, ...(lab && { lab }), ...(shot && { shot }) });
      return { answer, applied };
    } finally {
      asked?.done();
      if (lab) lab.stop();
      if (skills) await fs.rm(path.join(os.tmpdir(), 'webchat-skills', session), { recursive: true, force: true });
    }
  }

  async steer(name: string, session: string, text: string) {
    const harness = this.harness(name);
    if (!harness.steer) throw new Error(`${name} takes no message while it works.`);
    await harness.steer(session, text);
  }

  async sessions(harness: string, dir: string) {
    return (await this.harness(harness).sessions?.(dir)) ?? [];
  }

  private async changed(dir: string) {
    if (!existsSync(dir)) return;
    const at = existsSync(`${dir}.checkout`) ? await worktreeAt(dir) : ['-C', dir];
    const options = { maxBuffer: 64 << 20, signal: AbortSignal.timeout(LOOK_MS), env: { ...process.env, GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined, LC_ALL: 'C', ...NO_FETCH } };
    const git = async (...args: string[]) => {
      // --no-optional-locks does not stop git diff from rewriting the index.
      const { stdout, stderr } = await exec('git', [...at, ...NO_HOOKS, '-c', 'diff.autoRefreshIndex=false', '--no-optional-locks', '--literal-pathspecs', ...args], options);
      if (stderr.includes('could not open directory')) throw new Error(stderr);
      return stdout;
    };
    const find = (...args: string[]) =>
      git(...args).then(
        (out) => out.trim(),
        (error: { code?: unknown }) => {
          if (error.code !== 1) throw error;
          return '';
        },
      );
    const top = (
      await git('rev-parse', '--show-toplevel').catch((error: { stderr?: string }) => {
        if (!error.stderr?.includes('not a git repository')) throw error;
        return '';
      })
    ).trim();
    const folder = await fs.realpath(dir);
    if (!top || !within(folder, top)) return;
    // A clone made from a bundle has no origin/HEAD.
    let [base, fork] = ['', ''];
    for (const ref of ['origin/HEAD', 'origin/main', 'origin/master']) if (!fork && (await find('rev-parse', '-q', '--verify', `refs/remotes/${ref}`)) && (fork = await find('merge-base', 'HEAD', `refs/remotes/${ref}`))) base = ref;
    const committed = fork ? (await git(...DIFF, '--name-only', '-z', fork, 'HEAD', '--', folder)).split('\0') : [];
    const status = (await git('status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', SHUT, '--', folder)).split('\0');
    const fresh = new Set(status.filter((entry) => entry.startsWith('??')).map((entry) => entry.slice(3)));
    const files = [...new Set([...committed, ...status.map((entry) => entry.slice(3))].filter(Boolean))];
    const against = fork || (await find('rev-parse', '-q', '--verify', 'HEAD')) || (await find('hash-object', '-t', 'tree', '/dev/null'));
    const diff = (...args: string[]) =>
      git(...DIFF, ...args).catch((error: { stderr?: string }) => {
        if (/could not fetch|unable to read/.test(error.stderr ?? '')) throw new Error(NO_OLD_VERSION);
        throw error;
      });
    return { top, folder, find, diff, base, against, fresh, files, branch: await find('symbolic-ref', '-q', '--short', 'HEAD') };
  }

  async changes(dir: string) {
    const found = await this.changed(dir).catch(() => undefined);
    return { branch: found?.branch ?? '', files: (found?.files ?? []).filter((file) => file.length <= LIMITS.changedPathLength).slice(0, LIMITS.changedPaths) };
  }

  async changeList(dir: string, to: string) {
    const found = await this.changed(dir);
    if (!found) return;
    const { top, fresh } = found;
    const rows = await found.diff('--numstat', '-z', found.against, '--', found.folder).catch((error: Error) => {
      if (error.message !== NO_OLD_VERSION) throw error;
    });
    const counted = new Map<string, { added?: number; removed?: number }>();
    for (const row of rows?.split('\0').filter(Boolean) ?? []) {
      const [added, removed, ...name] = row.split('\t');
      counted.set(name.join('\t'), added === '-' ? {} : { added: Number(added), removed: Number(removed) });
    }
    const base = (found.base === 'origin/HEAD' && (await found.find('rev-parse', '--abbrev-ref', 'refs/remotes/origin/HEAD'))) || found.base;
    const list = { to, branch: found.branch.slice(0, LIMITS.branchLength), base: base.slice(0, LIMITS.branchLength), files: [] as Array<{ path: string; added?: number; removed?: number }> };
    let size = Buffer.byteLength(JSON.stringify({ ...list, more: found.files.length }));
    for (const file of found.files) {
      if (file.length > LIMITS.pathLength || file.includes('\n')) continue;
      const added = rows !== undefined && fresh.has(file) ? await newFile(path.join(top, file)).then((f) => f.added, () => undefined) : undefined;
      const entry = { path: file, ...(added !== undefined ? { added, removed: 0 } : counted.get(file)) };
      if ((size += Buffer.byteLength(JSON.stringify(entry)) + 1) > LIMITS.fileListBytes) break;
      list.files.push(entry);
    }
    const more = found.files.length - list.files.length;
    return { ...list, ...(more > 0 && { more }) };
  }

  async patch(dir: string, to: string, file: string) {
    const found = await this.changed(dir);
    if (!found?.files.includes(file)) return;
    const where = path.join(found.top, file);
    const { text } = found.fresh.has(file) ? await newFile(where) : { text: await found.diff(found.against, '--', where) };
    const lines = text.replace(/\n$/, '').split('\n');
    let [kept, size] = [0, 2];
    while (kept < lines.length && (size += Buffer.byteLength(JSON.stringify(lines[kept]))) <= LIMITS.patchBytes) kept++;
    return { to, text: lines.slice(0, kept).join('\n'), ...(kept < lines.length && { cut: true as const }) };
  }

  async files(dir: string) {
    const tracked = await exec('git', ['-C', dir, ...NO_HOOKS, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { maxBuffer: 64 << 20 }).then((r) => r.stdout.split('\0').filter(Boolean), () => undefined);
    const found = tracked ?? [];
    if (!tracked) for await (const file of fs.glob('**', { cwd: dir, exclude: (name) => name === 'node_modules' || path.basename(name).startsWith('.') })) if (found.push(file) >= 50_000) break;
    const dirs = new Set(found.flatMap((f) => f.split('/').slice(0, -1).map((_, i, parts) => `${parts.slice(0, i + 1).join('/')}/`)));
    const byDepth = [...dirs, ...found].filter((p) => p.length <= LIMITS.pathLength).map((p) => ({ p, depth: p.replace(/\/$/, '').split('/').length }));
    byDepth.sort((a, b) => a.depth - b.depth || a.p.localeCompare(b.p));
    const files: string[] = [];
    let size = 0;
    for (const { p } of byDepth) if ((size += Buffer.byteLength(p) + 3) <= LIMITS.fileListBytes) files.push(p);
    return files;
  }

  async end(session?: string) {
    await Promise.all([session && endLeft(session).catch((error: unknown) => console.error(error)), ...this.list.map((h) => h.end?.(session))]);
    for (const [id, lab] of this.labs) {
      if (session && id !== session) continue;
      this.labs.delete(id);
      await (await lab)?.close();
    }
  }
}
