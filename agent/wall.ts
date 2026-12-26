import os from 'node:os';
import path from 'node:path';
import { isSea } from 'node:sea';
import { onPath } from './claude.ts';
import { real } from './rulebook.ts';

export const WALLED = process.platform === 'darwin';

export const subpaths = (paths: string[]) => paths.map((p) => `(subpath ${JSON.stringify(real(p))})`).join(' ');

export const fileRules = (reads: string[], writes: string[]) => [
  '(deny file-write*)',
  `(allow file-write* ${subpaths(writes)} (literal "/dev/null") (literal "/dev/tty"))`,
  // File contents only: a path's lookup and a stat still work, which Node needs to resolve one.
  `(deny file-read-data ${subpaths(['/Users', '/Volumes', '/private/tmp', '/private/var/folders', os.homedir()])})`,
  `(allow file-read-data ${subpaths(reads)})`,
];

/** A Seatbelt filter for the names in a folder that a regular expression matches, and all below them. */
export const named = (dir: string, names: string) => `(regex #"^${real(dir).replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}/${names}(/.*)?$")`;

// A harness keeps its sign-in in the keychain, whose file the program itself writes: one it could not store after a refresh would sign the owner out.
const KEYCHAINS = path.join(os.homedir(), 'Library', 'Keychains');
const KEYCHAIN_LIST = path.join(os.homedir(), 'Library', 'Preferences', 'com.apple.security.plist');

const SERVICES = ['com.apple.SecurityServer', 'com.apple.system.opendirectoryd.libinfo', 'com.apple.SystemConfiguration.configd', 'com.apple.trustd.agent', 'com.apple.cfprefsd.daemon', 'com.apple.cfprefsd.agent'];

export const selfFiles = () => (isSea() ? [process.execPath] : [path.dirname(path.dirname(process.execPath)), path.join(import.meta.dirname, '..')]);

/** What Node on the PATH reads of its own. */
export async function nodeFiles() {
  const node = await onPath('node');
  return node ? [path.dirname(path.dirname(real(node)))] : [];
}

async function programFiles(program: string) {
  const file = real(program);
  const [root, inside] = file.split(`${path.sep}node_modules${path.sep}`);
  return inside === undefined ? [file] : [path.join(root!, 'node_modules'), ...(await nodeFiles())];
}

export interface Wall {
  reads: string[];
  writes: string[];
  keeps?: string[];
  sockets?: string;
}

/** The command that runs a program so that it reads and writes no file of the owner's but these. The network stays open. */
export async function walled(program: string, args: string[], { reads, writes, keeps = [], sockets = '' }: Wall): Promise<[string, string[]]> {
  if (!WALLED) return [program, args];
  const profile = [
    '(version 1)',
    '(allow default)',
    ...fileRules([...(await programFiles(program)), KEYCHAINS, KEYCHAIN_LIST, ...reads, ...writes], [KEYCHAINS, ...writes]),
    ...(keeps.length ? [`(allow file-read-data file-write* ${keeps.join(' ')})`] : []),
    '(deny user-preference-write)',
    '(deny mach-lookup)',
    `(allow mach-lookup ${SERVICES.map((name) => `(global-name "${name}")`).join(' ')})`,
    '(deny network-outbound (remote unix-socket))',
    `(allow network-outbound (literal "/private/var/run/mDNSResponder") ${subpaths(writes)} ${sockets})`,
    '(deny signal)',
    '(allow signal (target same-sandbox))',
  ];
  return ['/usr/bin/sandbox-exec', ['-p', profile.join('\n'), program, ...args]];
}
