import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { appOrigin, badgeCount, debugPort, feedVersion, INSTALL, keeps, laterVersion, leaveMount, mayBridge, mayNavigate, mayOpenWindow, mayUse, menu, offlinePage, opensOutside, ORIGIN, placeFor } from '../desktop/policy.ts';
import { Rings } from '../desktop/rings.ts';

async function waitFor(what: string, done: () => boolean) {
  for (let tries = 0; tries < 500 && !done(); tries++) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(done(), what);
}

test('the window holds to the built-in origin: it loads only that page and GitHub’s sign-in, opens other links in the system browser, and only that page gets the bridge and its permissions', () => {
  assert.equal(appOrigin(undefined, false), ORIGIN);
  assert.equal(appOrigin('http://r077-alice.localhost:5173/chat', false), 'http://r077-alice.localhost:5173', 'a local server, for work on the app');
  assert.equal(appOrigin('http://r077-alice.localhost:5173', true), ORIGIN, 'a packaged app ignores it');
  assert.equal(debugPort('9333', false), '9333');
  assert.equal(debugPort('9333', true), undefined, 'a packaged app opens no DevTools port');
  for (const bad of [undefined, '', '0', '9333 --inspect', '123456']) assert.equal(debugPort(bad, false), undefined, String(bad));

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
  const { port } = server.address() as AddressInfo;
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
