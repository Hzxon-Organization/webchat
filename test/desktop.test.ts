import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import pkg from '../package.json' with { type: 'json' };
import { callRoom, Room, type Handlers } from '../agent/room.ts';
import { accountFile, agentSocket, answers, newPipe } from '../agent/socket.ts';
import { AppAgent, repoTs } from '../desktop/agent.ts';
import { KeepAwake, type PowerSaveBlocker } from '../desktop/awake.ts';
import { Channel } from '../desktop/channel.ts';
import { appOrigin, badgeCount, debugPort, feedVersion, INSTALL, keeps, laterVersion, leaveMount, mayBridge, mayNavigate, mayOpenWindow, mayUse, menu, offlinePage, opensOutside, ORIGIN, packagedAgent, pairingFor, placeFor, socketProblem, testPick } from '../desktop/policy.ts';
import { Rings } from '../desktop/rings.ts';
import { newPairingCode } from '../shared/e2ee.ts';
import { waitFor } from './agentHelpers.ts';
import { logLines } from './fakes.ts';

test('the window holds to the built-in origin: it loads only that page and GitHub’s sign-in, opens other links in the system browser, and only that page gets the bridge and its permissions', () => {
  assert.equal(appOrigin(undefined, false), ORIGIN);
  assert.equal(appOrigin('http://r077-alice.localhost:5173/chat', false), 'http://r077-alice.localhost:5173', 'a local server, for work on the app');
  assert.equal(appOrigin('http://r077-alice.localhost:5173', true), ORIGIN, 'a packaged app ignores it');
  assert.equal(debugPort('9333', false), '9333');
  assert.equal(debugPort('9333', true), undefined, 'a packaged app opens no DevTools port');
  for (const bad of [undefined, '', '0', '9333 --inspect', '123456']) assert.equal(debugPort(bad, false), undefined, String(bad));
  assert.equal(testPick('/Users/alice/app', false), '/Users/alice/app');
  assert.equal(testPick('/Users/alice/app', true), undefined, 'a packaged app always asks');
  assert.equal(testPick('alice/app', false), undefined, 'only an absolute folder');
  // Electron's Node reaches a Unix socket only by a path of at most 104 bytes, which a long WEBCHAT_AGENT_HOME passes.
  assert.equal(socketProblem(agentSocket('/Users/alice/.webchat', 'darwin'), 'darwin'), undefined);
  assert.equal(socketProblem(`/${'a'.repeat(103)}`, 'darwin'), undefined);
  assert.match(socketProblem(`/${'a'.repeat(104)}`, 'darwin') ?? '', /105 bytes.*WEBCHAT_AGENT_HOME/);
  assert.equal(socketProblem(agentSocket(`C:\\${'a'.repeat(200)}`, 'win32'), 'win32'), undefined, 'a named pipe has no such limit');

  assert.ok(mayNavigate(`${ORIGIN}/chat/3`, ORIGIN));
  assert.ok(mayNavigate('https://github.com/login/oauth/authorize?client_id=x', ORIGIN), 'GitHub’s sign-in returns to the page');
  for (const url of ['https://webchat.tailaf4844.ts.net.evil.example/', 'http://webchat.tailaf4844.ts.net/', 'https://evil.example/', 'file:///etc/passwd', 'javascript:alert(1)', 'not a url']) {
    assert.ok(!mayNavigate(url, ORIGIN), url);
  }

  assert.ok(mayOpenWindow(`${ORIGIN}/board`, ORIGIN));
  assert.ok(!mayOpenWindow('https://github.com/Hzxon/webchat/pull/1', ORIGIN), 'a pull request opens in the browser');
  assert.ok(opensOutside('https://github.com/Hzxon/webchat/pull/1'));
  assert.ok(opensOutside('http://example.com/'));
  for (const url of ['file:///Applications/Calculator.app', 'smb://host/share', 'javascript:alert(1)', 'not a url']) assert.ok(!opensOutside(url), url);

  assert.ok(mayBridge(ORIGIN, ORIGIN));
  for (const frame of ['https://github.com', 'null', '', undefined]) assert.ok(!mayBridge(frame, ORIGIN), String(frame));

  assert.ok(mayUse('notifications', ORIGIN, ORIGIN));
  assert.ok(mayUse('clipboard-sanitized-write', `${ORIGIN}/chat/3`, ORIGIN));
  assert.ok(!mayUse('notifications', 'https://github.com', ORIGIN));
  for (const permission of ['media', 'geolocation', 'display-capture', 'clipboard-read', 'openExternal']) assert.ok(!mayUse(permission, ORIGIN, ORIGIN), permission);
});

test('the bridge hands the agent only a pairing code from the built-in origin', () => {
  const code = newPairingCode();
  assert.equal(pairingFor(`${ORIGIN}#${code}`, ORIGIN), `${ORIGIN}#${code}`);
  for (const text of [`https://evil.example#${code}`, `${ORIGIN}/#${code}`, `${ORIGIN}#${code}x`, `${ORIGIN}#`, code, 42, undefined]) {
    assert.equal(pairingFor(text, ORIGIN), undefined, String(text));
  }
});

test('the Dock badge follows the unread count in the page’s title and keeps it while an urgent name flashes', () => {
  assert.equal(badgeCount('(3) WebChat'), 3);
  assert.equal(badgeCount('WebChat'), 0);
  for (const title of ['URGENT: Alice', 'WebChat is offline', 'GitHub', '(3) WebChat extra']) assert.equal(badgeCount(title), undefined, title);
});

test('the menu keeps Close Window on macOS, DevTools and reload only for work on the app, and updates only when packaged', () => {
  const check = () => undefined;
  const quit = () => undefined;
  const roles = (items: ReturnType<typeof menu>) => [...JSON.stringify(items).matchAll(/"role":"(\w+)"/g)].map((match) => match[1]);
  assert.ok(roles(menu(true, true, check, quit)).includes('close'));
  assert.ok(roles(menu(true, true, check, quit)).includes('appMenu'));
  assert.ok(!roles(menu(true, false, check, quit)).includes('appMenu'));
  assert.ok(!roles(menu(true, true, check, quit)).includes('toggleDevTools'), 'a packaged app offers no DevTools');
  assert.ok(roles(menu(false, true, check, quit)).includes('toggleDevTools'));
  for (const mac of [true, false]) {
    assert.ok(JSON.stringify(menu(true, mac, check, quit)).includes('Check for Updates…'), `mac ${mac}`);
    assert.ok(!JSON.stringify(menu(false, mac, check, quit)).includes('Check for Updates…'), `mac ${mac}`);
  }
});

test('Cmd+W and Ctrl+W reach the page, which closes its tab, and Cmd+Q quits only through `quit`, which asks (R-113)', () => {
  type Item = { role?: string; accelerator?: string; click?: () => void; submenu?: Item[] };
  const all = (items: Item[]): Item[] => items.flatMap((item) => [item, ...all(item.submenu ?? [])]);
  const quit = () => undefined;
  for (const mac of [true, false]) {
    const items = all(menu(true, mac, () => undefined, quit) as Item[]);
    // Electron's own File menu and Quit take Cmd+W and Cmd+Q, and its Window menu closes on Ctrl+W off macOS.
    for (const role of ['fileMenu', 'quit', ...(mac ? [] : ['windowMenu', 'close'])]) assert.ok(!items.some((item) => item.role === role), `${role}, mac ${mac}`);
    assert.deepEqual(
      items.flatMap((item) => item.accelerator ?? []),
      mac ? ['CommandOrControl+Q', 'Shift+Command+W'] : ['CommandOrControl+Q'],
    );
    assert.equal(items.find((item) => item.accelerator === 'CommandOrControl+Q')?.click, quit);
  }
});

test('on macOS the app reads the newest release’s version from its feed, and only a plain one (D-231)', () => {
  assert.equal(feedVersion('version: 0.35.10\nfiles:\n  - url: WebChat-0.35.10-arm64-mac.zip\npath: WebChat-0.35.10-arm64-mac.zip\n'), '0.35.10');
  for (const feed of ['version: 9.0.0/../../x\n', 'version: "9.0.0"\n', 'path: version: 9.0.0\n', '<html>Not found</html>', '']) assert.equal(feedVersion(feed), undefined, feed);
  assert.ok(laterVersion('0.35.10', '0.35.4'), 'numbers compare as numbers');
  assert.ok(laterVersion('1.0.0', '0.99.9'));
  assert.ok(!laterVersion('0.35.4', '0.35.4'), 'the same release');
  assert.ok(!laterVersion('0.35.4', '0.36.0'), 'an older release');
});

test('a page that does not load leaves a page that says so and links back to the origin', () => {
  const page = decodeURIComponent(offlinePage(ORIGIN).replace(/^data:text\/html;charset=utf-8,/, ''));
  assert.ok(page.includes(`<a href="${ORIGIN}/">Retry</a>`));
  assert.ok(mayNavigate(`${ORIGIN}/`, ORIGIN), 'Retry is a navigation the window allows');
  assert.ok(!page.includes('<script'), 'it runs nothing');
});

test('the agent’s socket is a file in its folder; on Windows a pipe it names anew at each start, and its clients heed only an agent that proves itself (K-98)', { timeout: 15_000 }, async () => {
  assert.equal(agentSocket('/home/alice/.webchat', 'linux'), '/home/alice/.webchat/keyholder.sock');
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'k98-'));
  assert.notEqual(agentSocket(home, 'win32'), agentSocket(home, 'win32'), 'before the first start, a random name nothing serves');
  const first = await newPipe(home);
  assert.match(first, /^\\\\\.\\pipe\\webchat-agent-[0-9a-f]{32}$/);
  assert.equal(agentSocket(home, 'win32'), first);
  assert.notEqual(await newPipe(home), first);

  const name = path.join(home, 'k.sock');
  await fs.writeFile(path.join(home, 'pipe'), JSON.stringify({ name, key: randomBytes(32).toString('hex') }));
  assert.equal(agentSocket(home, 'win32'), name);
  const squatter = net.createServer((s) =>
    s.on('error', () => undefined).on('data', (line) => {
      const { id } = JSON.parse(line.toString().split('\n')[0]!) as { id: number };
      s.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'live', params: {} })}\n${JSON.stringify({ jsonrpc: '2.0', id, result: { version: pkg.version } })}\n`);
    }),
  );
  const heard: string[] = [];
  const channel = new Channel({ socket: () => agentSocket(home, 'win32'), heard: (method) => heard.push(method), retryMs: 20 });
  const room = new Room({ version: pkg.version });
  try {
    await new Promise<void>((resolve) => squatter.listen(name, resolve));
    assert.equal(await answers(name), false, 'so the app starts its own agent');
    await assert.rejects(callRoom(name, 'status', {}, pkg.version), /not your agent/);
    channel.open();
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(heard.length, 0, 'the page hears nothing from it');
    squatter.close();

    room.account(7);
    await room.listen(name, { status: async () => ({ text: 'Taking cards.', paired: true, asleep: false }) } as unknown as Handlers);
    assert.equal(await answers(name), true);
    assert.equal((await callRoom(name, 'status', {}, pkg.version)).text, 'Taking cards.');
    await waitFor('the page hears the agent', () => heard.includes('self'));
  } finally {
    channel.close();
    room.close();
    squatter.close();
    await fs.rm(home, { recursive: true, force: true });
  }
});

test('a packaged app runs its agent’s script on its own Electron, on macOS the helper, which has no Dock icon, and with no debugger to open (D-224, D-317)', () => {
  const contents = '/Users/ann/Applications/WebChat.app/Contents';
  assert.deepEqual(packagedAgent(`${contents}/MacOS/WebChat`, `${contents}/Resources`, 'darwin'), {
    argv: [`${contents}/Frameworks/WebChat Helper.app/Contents/MacOS/WebChat Helper`, '--disable-sigusr1', `${contents}/Resources/webchat-agent.mjs`, 'desktop'],
    env: { ELECTRON_RUN_AS_NODE: '1' },
  });
  assert.deepEqual(packagedAgent('/opt/WebChat/webchat-desktop', '/opt/WebChat/resources', 'linux').argv, ['/opt/WebChat/webchat-desktop', '--disable-sigusr1', '/opt/WebChat/resources/webchat-agent.mjs', 'desktop']);
  assert.deepEqual(packagedAgent('C:/WebChat/WebChat.exe', 'C:/WebChat/resources', 'win32').argv, ['C:/WebChat/WebChat.exe', '--disable-sigusr1', path.join('C:/WebChat/resources', 'webchat-agent.mjs'), 'desktop']);
});

test('on Linux the app keeps the person’s own environment, without the folders and names an AppImage gives it (K-291)', () => {
  const own = { HOME: '/home/ann', PATH: '/home/ann/.local/bin:/usr/bin:/bin', XDG_DATA_DIRS: '/usr/share/ubuntu:/usr/share/' };
  // What AppImage's runtime and electron-builder's AppRun set, here twice, as after an update in place.
  const start = (env: NodeJS.ProcessEnv, mount: string): NodeJS.ProcessEnv => ({
    ...env,
    APPIMAGE: '/home/ann/WebChat.AppImage',
    APPDIR: mount,
    ARGV0: './WebChat.AppImage',
    OWD: '/home/ann',
    PATH: `${mount}:${mount}/usr/sbin:${env.PATH}`,
    XDG_DATA_DIRS: `${mount}/usr/share/:${env.XDG_DATA_DIRS}:/usr/share/gnome`,
    LD_LIBRARY_PATH: `${mount}/usr/lib${env.LD_LIBRARY_PATH ? `:${env.LD_LIBRARY_PATH}` : ''}`,
    GSETTINGS_SCHEMA_DIR: `${mount}/usr/share/glib-2.0/schemas`,
  });
  const env = start(start(own, '/tmp/.mount_WebChaL11i9p'), '/tmp/.mount_WebChadKCMEn');
  leaveMount(env);
  // electron-updater replaces the file that APPIMAGE names.
  assert.deepEqual(env, { ...own, APPIMAGE: '/home/ann/WebChat.AppImage', XDG_DATA_DIRS: `${own.XDG_DATA_DIRS}:/usr/share/gnome:/usr/share/gnome` });

  const library = start({ ...own, LD_LIBRARY_PATH: '/opt/cuda/lib' }, '/tmp/.mount_WebChaL11i9p');
  leaveMount(library);
  assert.equal(library.LD_LIBRARY_PATH, '/opt/cuda/lib', 'the person’s own stays');
  const mac = { ...own };
  leaveMount(mac);
  assert.deepEqual(mac, own, 'with no AppImage nothing changes');
});

async function paired(home: string) {
  await fs.mkdir(path.dirname(accountFile(home)), { recursive: true });
  await fs.writeFile(accountFile(home), '{}');
  return accountFile(home);
}

test('the app starts no agent that has neither an account nor a code, since it would only wait (D-227)', { timeout: 15_000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'd227-desktop-'));
  const said = path.join(dir, 'said');
  const program = `require('fs').appendFileSync(process.argv[1], (process.env.WEBCHAT_PAIRING || 'no code') + '\\n'); if (!process.env.WEBCHAT_PAIRING) setInterval(() => {}, 1e9);`;
  const agent = new AppAgent({ argv: [process.execPath, '-e', program, said], socket: () => path.join(dir, 'keyholder.sock'), account: accountFile(dir), restartMs: 50 });
  const lines = async () => (await fs.readFile(said, 'utf8').catch(() => '')).split('\n').slice(0, -1);

  try {
    assert.equal(await agent.start(), false);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.ok(!agent.running && !existsSync(said), 'it started nothing');
    const code = `${ORIGIN}#${newPairingCode()}`;
    assert.equal(await agent.pair(code), true, 'a code starts one');
    await waitFor('the agent with the code exits', async () => (await lines()).length === 1 && !agent.running);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.deepEqual(await lines(), [code], 'and nothing starts it again');
    await paired(dir);
    assert.equal(await agent.start(), true, 'an account starts one too');
    await waitFor('the paired agent starts', async () => (await lines()).length === 2);
    assert.deepEqual(await lines(), [code, 'no code']);
  } finally {
    await agent.stop();
  }
});

test('the app runs one agent: none while another answers on the socket, and it hands its own the code in the environment, never the arguments', { timeout: 15_000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'r077-desktop-'));
  const socket = path.join(dir, 'keyholder.sock');
  const said = path.join(dir, 'said');
  const program = `require('fs').appendFileSync(process.argv[1], JSON.stringify({ code: process.env.WEBCHAT_PAIRING, as: process.env.WEBCHAT_STAND_IN, argv: process.argv }) + '\\n'); setInterval(() => {}, 1e9);`;
  const agent = new AppAgent({ argv: [process.execPath, '-e', program, said], env: { WEBCHAT_STAND_IN: 'node' }, socket: () => socket, account: await paired(dir), restartMs: 50 });
  const lines = () => logLines<{ code: string; as: string; argv: string[] }>(said);

  const other = net.createServer();
  await new Promise<void>((resolve) => other.listen(socket, resolve));
  assert.equal(await agent.start(), false);
  assert.equal(await agent.pair(`${ORIGIN}#${newPairingCode()}`), false, 'nor pairs one');
  assert.ok(!existsSync(said), 'it started nothing');
  await new Promise((resolve) => other.close(resolve));

  assert.equal(await agent.start(), true);
  await waitFor('the agent starts', async () => (await lines()).length === 1);
  const code = `${ORIGIN}#${newPairingCode()}`;
  assert.equal(await agent.pair(code), true);
  await waitFor('the agent starts again with the code', async () => (await lines()).length === 2);
  const [first, second] = await lines();
  assert.equal(first!.code, '');
  assert.equal(first!.as, 'node', 'with the environment the app adds, as a packaged app’s ELECTRON_RUN_AS_NODE (D-224)');
  assert.equal(second!.code, code);
  assert.ok(!second!.argv.some((arg) => arg.includes(code.split('#')[1]!)));
  await agent.stop();
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal((await lines()).length, 2, 'a stopped agent does not start again');
  assert.equal(agent.pick('/Users/alice/app'), false, 'a stopped agent takes no pick');
});

test('a code or a quit that comes while the app still looks for another agent leaves one agent, or none (K-438)', { timeout: 15_000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'k438-desktop-'));
  const socket = path.join(dir, 'keyholder.sock');
  const said = path.join(dir, 'said');
  const program = `require('fs').appendFileSync(process.argv[1], (process.env.WEBCHAT_PAIRING || 'no code') + ' ' + process.pid + '\\n'); setInterval(() => {}, 1e9);`;
  const agent = new AppAgent({ argv: [process.execPath, '-e', program, said], socket: () => socket, account: await paired(dir), restartMs: 50 });
  const lines = async () => (await fs.readFile(said, 'utf8').catch(() => '')).split('\n').slice(0, -1);
  const settled = () => new Promise((resolve) => setTimeout(resolve, 400));

  try {
    const first = agent.start();
    const code = `${ORIGIN}#${newPairingCode()}`;
    assert.deepEqual(await Promise.all([first, agent.pair(code)]), [false, true]);
    await settled();
    assert.deepEqual((await lines()).map((line) => line.split(' ').slice(0, -1).join(' ')), [code]);

    await agent.stop();
    const late = [agent.start(), agent.pair(code)];
    await agent.stop();
    assert.deepEqual(await Promise.all(late), [false, false]);
    await settled();
    assert.equal((await lines()).length, 1, 'a stopped app starts none');
  } finally {
    void agent.stop();
    await settled();
    for (const line of await lines()) try { process.kill(Number(line.split(' ').at(-1))); } catch { /* It stopped. */ }
  }
});

test('two codes in a row leave the agent of the second, also while the one before them is slow to stop (K-438)', { timeout: 15_000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'k438-slow-'));
  const socket = path.join(dir, 'k.sock');
  const program = `const fs = require('fs'), net = require('net'); net.createServer((s) => s.end()).listen(process.argv[1]); fs.appendFileSync(process.argv[2], process.env.WEBCHAT_PAIRING + '\\n'); process.on('SIGTERM', () => setTimeout(() => process.exit(), 200));`;
  const said = path.join(dir, 'said');
  const agent = new AppAgent({ argv: [process.execPath, '-e', program, socket, said], socket: () => socket, account: await paired(dir) });
  const heard = async (code: string) => {
    while (!(await fs.readFile(said, 'utf8').catch(() => '')).split('\n').includes(code)) await new Promise((resolve) => setTimeout(resolve, 20));
  };
  try {
    await agent.start('one');
    await heard('one');
    assert.deepEqual(await Promise.all([agent.pair('two'), agent.pair('three')]), [false, true]);
    await heard('three');
    assert.equal(await fs.readFile(said, 'utf8'), 'one\nthree\n');
  } finally {
    await agent.stop();
  }
});

test('an update whose script does not download fails, and one that does runs whole (K-437)', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'k437-desktop-'));
  const bin = path.join(dir, 'bin');
  const ran = path.join(dir, 'ran');
  await fs.mkdir(bin);
  const install = async (curl: string) => {
    await fs.writeFile(path.join(bin, 'curl'), `#!/bin/sh\n${curl}\n`, { mode: 0o755 });
    const env = { PATH: `${bin}:${process.env.PATH}`, RAN: ran };
    return promisify(execFile)('/bin/sh', ['-c', INSTALL, 'sh', 'https://releases.test/install-desktop.sh'], { env }).then(() => 0, (error: { code: number }) => error.code);
  };
  assert.equal(await install('echo "curl: (6) Could not resolve host" >&2; exit 6'), 6);
  assert.equal(await install(`echo 'echo half >> "$RAN"'; exit 18`), 18);
  assert.ok(!existsSync(ran), 'half a script never runs');
  assert.equal(await install(`echo 'echo "$RAN" | grep -q ran && echo done >> "$RAN"'`), 0);
  assert.equal(await fs.readFile(ran, 'utf8'), 'done\n');
  assert.equal(await install("echo 'exit 3'"), 3, 'and a script that fails says so');
});

test('the app hands its own agent a picked folder on stdin, one line each (R-082, D-177)', { timeout: 15_000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'r082-desktop-'));
  const heard = path.join(dir, 'heard');
  const program = `require('readline').createInterface({ input: process.stdin }).on('line', (line) => require('fs').appendFileSync(process.argv[1], line + '\\n'));`;
  const agent = new AppAgent({ argv: [process.execPath, '-e', program, heard], socket: () => path.join(dir, 'keyholder.sock'), account: await paired(dir) });
  assert.equal(agent.pick('/Users/alice/app'), false, 'no agent yet');
  assert.equal(await agent.start(), true);
  assert.equal(agent.pick('/Users/alice/app'), true);
  assert.equal(agent.pick('/Users/alice/other app'), true);
  await waitFor('the agent hears both', async () => (await fs.readFile(heard, 'utf8').catch(() => '')) === '/Users/alice/app\n/Users/alice/other app\n');
  await agent.stop();
});

test('the repository’s agent stops when the app that runs it goes, even when the app is killed and stops nothing (R-077)', { timeout: 60_000 }, async () => {
  const repo = path.resolve(import.meta.dirname, '..');
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-orphan-'));
  const [command, ...args] = repoTs(repo);
  const child = spawn(command!, [...args, path.join(repo, 'agent', 'index.ts'), 'desktop'], { cwd: repo, env: { ...process.env, WEBCHAT_AGENT_HOME: home }, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
  let said = '';
  for (const out of [child.stdout, child.stderr]) out.on('data', (chunk: Buffer) => (said += chunk));
  const exited = new Promise<number | null>((resolve) => child.once('exit', resolve));
  try {
    await waitFor('the agent waits to be paired', () => said.includes('Not paired'));
    child.stdin.end();
    const code = await Promise.race([exited, new Promise<'running'>((resolve) => setTimeout(() => resolve('running'), 10_000))]);
    assert.notEqual(code, 'running', 'the agent still runs with nobody holding its pipe');
  } finally {
    try {
      process.kill(-child.pid!, 'SIGKILL');
    } catch {}
    await fs.rm(home, { recursive: true, force: true });
  }
});

test('the repository’s agent, which the app runs for work on it, starts itself again from any folder, as it does for an ACP agent’s answer server (R-077)', { timeout: 30_000 }, async () => {
  const run = promisify(execFile);
  const repo = path.resolve(import.meta.dirname, '..');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-self-'));
  try {
    const self = path.join(dir, 'self.ts');
    await fs.writeFile(self, 'console.log(JSON.stringify([process.execPath, ...process.execArgv]));\n');
    const [command, ...args] = repoTs(repo);
    const argv = JSON.parse((await run(command!, [...args, self], { cwd: repo })).stdout) as string[];
    const again = await run(argv[0]!, [...argv.slice(1), path.join(repo, 'agent', 'index.ts'), '--version'], { cwd: dir }).catch((error: { stderr?: string }) => ({ stdout: '', stderr: error.stderr ?? '' }));
    assert.match(again.stdout, /^\d+\.\d+\.\d+/, again.stderr);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('the app’s channel waits quietly while no agent answers on its socket, and connects at once to one that starts a moment after it (R-077, D-224)', { timeout: 15_000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'webchat-channel-'));
  const socket = path.join(dir, 'keyholder.sock');
  const heard: string[] = [];
  const channel = new Channel({ socket: () => socket, heard: (method) => heard.push(method) });
  const server = net.createServer((s) => s.on('data', () => s.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'live', params: {} })}\n`)));
  try {
    const opened = Date.now();
    channel.open();
    await new Promise((resolve) => setTimeout(resolve, 200));
    await new Promise<void>((resolve) => server.listen(socket, resolve));
    await waitFor('the channel connects once the agent listens', () => heard.includes('live'));
    assert.ok(Date.now() - opened < 1000, `it took ${Date.now() - opened} ms`);
  } finally {
    channel.close();
    server.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('a window built again opens where the last page was, on the built-in origin only, and a page leaves the next one only a text of bounded size (R-110, D-234)', () => {
  assert.equal(placeFor(`${ORIGIN}/#/chat/7`, ORIGIN), `${ORIGIN}/#/chat/7`);
  assert.equal(placeFor(undefined, ORIGIN), ORIGIN);
  assert.equal(placeFor('https://github.com/login', ORIGIN), ORIGIN, 'the window showed GitHub’s sign-in when it went');
  assert.equal(keeps('{"cursor":7}'), '{"cursor":7}');
  assert.equal(keeps({ cursor: 7 }), undefined);
  assert.equal(keeps('x'.repeat(100_001)), undefined);
});

test('the app’s own ring stream tells of each ring and each connection, and connects again when the server refuses, ends the stream or goes silent (R-110, D-234)', { timeout: 15_000 }, async () => {
  const streams: http.ServerResponse[] = [];
  let refuse = true;
  let mute = false;
  let asked = 0;
  const server = http.createServer((_, res) => {
    asked++;
    if (mute) return void (mute = false);
    if (refuse) return void res.writeHead(401).end();
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('retry: 3000\n\n');
    streams.push(res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  let heard = 0;
  const rings = new Rings({ request: () => http.request({ host: '127.0.0.1', port, path: '/api/events' }), ring: () => heard++, silentMs: 400, retryMs: 10 });
  try {
    rings.open();
    await waitFor('the app asks again after a refusal', () => asked >= 2);
    assert.deepEqual([rings.live, heard], [false, 0]);

    refuse = false;
    await waitFor('the stream connects', () => rings.live);
    assert.equal(heard, 1);

    streams[0]!.write(': \n\n');
    streams[0]!.write('event: ring\nda');
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(heard, 1);
    streams[0]!.write('ta: {}\n\nevent: ring\ndata: {}\n\n');
    await waitFor('both rings are heard', () => heard === 3);

    streams[0]!.end();
    await waitFor('the app connects again when the stream ends', () => streams.length === 2 && heard === 4);
    await waitFor('the app connects again when the stream goes silent', () => streams.length === 3 && heard === 5);

    mute = true;
    streams[2]!.end();
    await waitFor('the app asks again when its request gets no answer (K-529)', () => streams.length === 4 && heard === 6);

    rings.close();
    assert.equal(rings.live, false);
    await waitFor('closing ends the request', () => streams[3]!.destroyed);
    const before = asked;
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual([asked, heard], [before, 6], 'closed, it asks no more');
  } finally {
    rings.close();
    server.closeAllConnections();
    server.close();
  }
});

function fakeBlocker() {
  let next = 1;
  const active = new Map<number, string>();
  const started: string[] = [];
  const blocker: PowerSaveBlocker = {
    start(type) {
      const id = next++;
      active.set(id, type);
      started.push(type);
      return id;
    },
    stop(id) {
      active.delete(id);
    },
    isStarted(id) {
      return active.has(id);
    },
  };
  return { blocker, active, started };
}

test('KeepAwake holds prevent-app-suspension while busy and enabled, lets go when work ends, the switch turns off, or the app quits, and persists its choice (R-41, D-289)', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'r41-awake-'));
  const file = path.join(dir, 'settings.json');
  try {
    const { blocker, active, started } = fakeBlocker();
    const awake = new KeepAwake(blocker, file);
    assert.equal(awake.enabled, true, 'on by default');
    assert.equal(awake.holding, false);

    awake.setBusy(true);
    assert.equal(awake.holding, true);
    assert.deepEqual(started, ['prevent-app-suspension']);
    assert.equal(active.size, 1);

    awake.setBusy(true);
    assert.equal(started.length, 1, 'idempotent while already holding');

    awake.setBusy(false);
    assert.equal(awake.holding, false);
    assert.equal(active.size, 0);

    awake.setBusy(true);
    assert.equal(awake.holding, true);
    awake.setEnabled(false);
    assert.equal(awake.enabled, false);
    assert.equal(awake.holding, false, 'turning the switch off releases the hold');
    assert.equal(active.size, 0);

    const before = started.length;
    awake.setBusy(false);
    awake.setBusy(true);
    assert.equal(started.length, before, 'with the switch off, no hold ever starts');
    assert.equal(awake.holding, false);

    // Persisted across restarts.
    const reloaded = new KeepAwake(blocker, file);
    assert.equal(reloaded.enabled, false);
    reloaded.setBusy(true);
    assert.equal(reloaded.holding, false);

    reloaded.setEnabled(true);
    assert.equal(reloaded.holding, true, 'turning the switch back on while busy holds at once');
    reloaded.stop();
    assert.equal(reloaded.holding, false, 'quitting releases the hold');
    assert.equal(active.size, 0);

    reloaded.setBusy(true);
    assert.equal(reloaded.holding, false, 'stopped does not re-acquire');
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('the agent pushes busy over the desktop channel, a page that connects mid-turn hears it, and closing the agent releases the hold (R-41, D-289)', { timeout: 15_000 }, async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'r41-channel-'));
  const socket = path.join(dir, 'keyholder.sock');
  const file = path.join(dir, 'settings.json');
  const { blocker, active } = fakeBlocker();
  const awake = new KeepAwake(blocker, file);
  const room = new Room({ version: pkg.version });
  const channel = new Channel({
    socket: () => socket,
    heard: (method, params) => {
      if (method === 'busy') awake.setBusy((params as { busy?: unknown } | undefined)?.busy === true);
      if (method === 'closed') awake.setBusy(false);
    },
    retryMs: 20,
  });
  let late: Channel | undefined;
  try {
    await room.listen(socket, { working: async () => [], deliver: async () => undefined } as unknown as Handlers);
    channel.open();
    await waitFor('channel connects', () => room.paged);
    assert.equal(awake.holding, false, 'an agent that has not sent busy counts as not busy');

    room.busy(true);
    await waitFor('desktop holds while busy', () => awake.holding && active.size === 1);

    // A page connecting mid-turn hears busy right away.
    const lateBlocker = fakeBlocker();
    const lateAwake = new KeepAwake(lateBlocker.blocker, file);
    late = new Channel({
      socket: () => socket,
      heard: (method, params) => {
        if (method === 'busy') lateAwake.setBusy((params as { busy?: unknown } | undefined)?.busy === true);
        if (method === 'closed') lateAwake.setBusy(false);
      },
      retryMs: 20,
    });
    late.open();
    await waitFor('late page hears busy', () => lateAwake.holding);

    room.busy(false);
    await waitFor('desktop lets go when work ends', () => !awake.holding && !lateAwake.holding && active.size === 0);

    room.busy(true);
    await waitFor('desktop holds again', () => awake.holding);

    // Agent stops or crashes mid-turn.
    room.close();
    await waitFor('desktop lets go when the agent stops', () => !awake.holding && !lateAwake.holding && active.size === 0);
  } finally {
    late?.close();
    channel.close();
    room.close();
    awake.stop();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
