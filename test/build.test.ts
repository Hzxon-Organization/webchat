import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { before, describe, test } from 'node:test';
import { buildId } from '../server/app.js';

const clientBuild = '../client/src/build.ts';

const page = (bundle: string) => `<head><script type="module" src="/assets/index-${bundle}.js"></script></head>`;
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

describe('The reload after a deploy in client/src/build.ts (D-040)', () => {
  let noteBuild: (response: Response) => void;
  let served: string | null = page('A');
  const reloads: string[] = [];
  const respond = (build: string) => noteBuild(new Response(null, { headers: { 'x-webchat-build': build } }));

  before(async () => {
    Object.assign(globalThis, {
      fetch: async () => new Response(served, { status: served === null ? 502 : 200 }),
      document: { head: { innerHTML: page('A') }, visibilityState: 'hidden', addEventListener() {}, removeEventListener() {} },
      window: { addEventListener() {}, removeEventListener() {} },
      location: { replace: (url: string) => reloads.push(url) },
    });
    ({ noteBuild } = await import(clientBuild));
  });

  test('a deploy that leaves the page as it is does not reload the tab (K-36)', async () => {
    respond('deploy-1');
    respond('deploy-2');
    await settle();
    assert.deepEqual(reloads, []);
  });

  test('a page that fails to load leaves the reload for the next answer', async () => {
    served = null;
    respond('deploy-3');
    await settle();
    assert.deepEqual(reloads, []);
  });

  test('a deploy with new bundle files reloads the tab once', async () => {
    served = page('B');
    respond('deploy-3');
    respond('deploy-3');
    await settle();
    respond('deploy-4');
    await settle();
    assert.deepEqual(reloads, ['/']);
  });

  test('a hold for what the device keeps too, such as a draft, does not keep the desktop app from giving up the page (D-234)', async () => {
    const { holdReloadWhile, pageHolds } = await import(clientBuild);
    const draft = holdReloadWhile(() => true, true);
    assert.equal(pageHolds(), false, 'the next page finds the draft on the device');
    let sending = true;
    const send = holdReloadWhile(() => sending);
    assert.equal(pageHolds(), true, 'a message on its way lives only in this page');
    sending = false;
    assert.equal(pageHolds(), false);
    draft();
    send();
  });
});

describe('A page the service worker served from the device (D-273)', () => {
  const [cachedName, clientBuildAgain] = ['shell-A', `${clientBuild}?cached`];
  const kept = new Map<string, string>();
  const reloads: string[] = [];
  let served = page('A');
  let asked = 0;
  let respond: (build: string) => void;

  const load = async (query: string) => {
    [reloads.length, asked] = [0, 0];
    Object.assign(globalThis, {
      fetch: async () => (asked++, new Response(served)),
      caches: {
        match: async () => kept.has(cachedName) ? new Response(kept.get(cachedName)) : undefined,
        keys: async () => [...kept.keys()],
        delete: async (name: string) => kept.delete(name),
      },
      location: { replace: (url: string) => reloads.push(url) },
    });
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { serviceWorker: { controller: {}, getRegistration: async () => undefined } } });
    const { noteBuild } = await import(`${clientBuildAgain}${query}`);
    respond = (build: string) => noteBuild(new Response(null, { headers: { 'x-webchat-build': build } }));
  };

  test('checks at its first answer whether a deploy replaced it, and stays when none did', async () => {
    await load('1');
    respond('deploy-1');
    respond('deploy-1');
    await settle();
    assert.deepEqual([asked, reloads], [1, []]);
  });

  test('reloads into the new files the worker holds by then', async () => {
    served = page('B');
    kept.set(cachedName, page('B'));
    await load('2');
    respond('deploy-2');
    await settle();
    assert.deepEqual([reloads, kept.size], [['/'], 1]);
  });

  test('drops the old files first when the worker still holds them, so the reload never shows the old page again', async () => {
    kept.set(cachedName, page('A'));
    await load('3');
    respond('deploy-2');
    await settle();
    assert.deepEqual([reloads, kept.size], [['/'], 0]);
  });
});

describe('A pane whose address is a hash, in client/src/build.ts (K-417)', () => {
  // A browser jumps inside the page, and loads nothing, when an address differs from the one it has only after the #.
  const browser = (at: string) => {
    const tab = { at: new URL(at, 'http://chat.test'), loads: 0 };
    const before = (url: URL) => url.href.split('#')[0];
    const replace = (to: string) => {
      const next = new URL(to, tab.at);
      if (!next.hash || before(next) !== before(tab.at)) tab.loads++;
      tab.at = next;
    };
    return Object.assign(tab, { location: { replace, reload: () => tab.loads++ } });
  };

  for (const [pane, address] of [['the Bots page', '/#/bots'], ['a grid of sessions', '/#/grid/g1/0/a/']] as const) {
    test(`loads the new version on ${pane}, at the same address`, async () => {
      const tab = browser(address);
      Object.assign(globalThis, { fetch: async () => new Response(page('B')), location: tab.location });
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
      const { noteBuild, setReloadTarget } = await import(`${clientBuild}?hash=${encodeURIComponent(address)}`);
      setReloadTarget(() => address);
      for (const build of ['deploy-1', 'deploy-2']) noteBuild(new Response(null, { headers: { 'x-webchat-build': build } }));
      await settle();
      assert.deepEqual([tab.loads, tab.at.pathname + tab.at.hash], [1, address]);
    });
  }
});

describe("The build name of a server without one in its settings (D-040)", () => {
  test('changes when only the service worker changes, so tabs update it (K-36)', () => {
    const clientDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webchat-build-'));
    fs.writeFileSync(path.join(clientDir, 'index.html'), page('A'));
    fs.writeFileSync(path.join(clientDir, 'sw.js'), 'self.version = 1;');
    const first = buildId({ build: undefined, clientDir });
    fs.writeFileSync(path.join(clientDir, 'sw.js'), 'self.version = 2;');
    assert.notEqual(buildId({ build: undefined, clientDir }), first);
  });
});

describe('The cascade layer order', () => {
  test('is declared in index.html, ahead of every stylesheet, with the reset under the page (D-181)', () => {
    const html = fs.readFileSync(path.join(import.meta.dirname, '../client/index.html'), 'utf8');
    const head = html.slice(0, html.indexOf('</head>'));
    assert.deepEqual(/<style>\s*@layer ([^;]+);/.exec(head)?.[1]?.split(/\s*,\s*/), ['reset', 'app']);
    assert.ok(!/rel="stylesheet"/.test(head.slice(0, head.indexOf('<style>'))));
  });
});
