import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { before, describe, test } from 'node:test';
import { buildId } from '../server/app.js';

// The path lives in a variable so the tools tsconfig, which has no DOM types, does not typecheck
// the client module. tsx still loads it.
const clientBuild = '../client/src/build.ts';

const page = (bundle: string) => `<head><script type="module" src="/assets/index-${bundle}.js"></script></head>`;
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

// The module keeps the build it saw across calls, as a tab does, so the tests run in order.
describe('The reload after a deploy in client/src/build.ts (D-040)', () => {
  let noteBuild: (response: Response) => void;
  /** The page the server hands out now. Null answers 502. */
  let served: string | null = page('A');
  const reloads: string[] = [];
  const respond = (build: string) => noteBuild(new Response(null, { headers: { 'x-webchat-build': build } }));

  before(async () => {
    // A hidden tab reloads at once, so a reload shows up without waiting 30 seconds.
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
  // The first statement that names a layer fixes its place. The build links a CSS Module before
  // layers.css, so declared there, `reset` landed above `app` and every button lost its color.
  test('is declared in index.html, ahead of every stylesheet, with the reset under the page (D-181)', () => {
    const html = fs.readFileSync(path.join(import.meta.dirname, '../client/index.html'), 'utf8');
    const head = html.slice(0, html.indexOf('</head>'));
    assert.deepEqual(/<style>\s*@layer ([^;]+);/.exec(head)?.[1]?.split(/\s*,\s*/), ['reset', 'app']);
    assert.ok(!/rel="stylesheet"/.test(head.slice(0, head.indexOf('<style>'))));
  });
});
