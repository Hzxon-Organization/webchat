import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';

const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8', maxBuffer: 64 << 20 }).split('\0').filter(Boolean);
const read = (file: string) => readFileSync(file, 'utf8');
const stylesheets = files.filter((file) => file.startsWith('client/src/') && file.endsWith('.css'));
const PAGE = ['client/src/'];
const APP = ['client/src/', 'server/', 'shared/'];
const ALL = [...APP, 'desktop/'];

const BOUNDARIES: [says: string, roots: string[], pattern: RegExp, allowed: string[], bad: string][] = [
  ['ask the API through request in api.ts (D-273)', PAGE, /\bfetch\(\s*['"`]\/api/, ['client/src/api.ts', 'client/src/sw.ts'], "await fetch('/api/sync')"],
  ['name colors by the variables of base.css (D-083)', ['client/src/styles/'], /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|oklch|lab)\(/i, ['base', 'board', 'chat', 'print'].map((name) => `client/src/styles/${name}.css`), 'color: #123456;'],
  ['position menus and dialogs without the Popover API, which Safari before 17 lacks (D-052)', PAGE, /\bpopover(Target|TargetAction)?=|\b(show|hide|toggle)Popover\(|:popover-open/, [], '<div popover="auto">'],
  ['write no lookbehind: Safari before 16.4 fails to parse the whole file (D-052)', ['client/src/', 'shared/'], /\(\?<[=!]/, [], '/(?<=a)b/'],
  ['call no web API that Safari 15.4 lacks, and that its types do not know is missing (D-052)', ['client/src/', 'shared/'], /\bURL\.(parse|canParse)\(|\bAbortSignal\.(any|timeout)\(/, [], 'const url = URL.parse(href);'],
  ['load what comes after sign-in through loadChatCode (D-260)', ['App', 'main', 'components/AuthScreen', 'components/UnlockScreen'].map((name) => `client/src/${name}.tsx`), /^import\s+(?!type\b)[^'"]*from\s+['"](\.\.?\/)+chat(\/[^'"]*)?['"]/, [], "import { startChat } from './chat';"],
  ['load global stylesheets through layers.css (D-181)', PAGE, /^import\s+['"](?![^'"]*\.module\.css)[^'"]*\.css['"]/, ['client/src/main.tsx'], "import './styles/chat.css';"],
  ['let a message box keep what was typed, and show tooLong (D-223)', PAGE, /\bmaxLength=\{[^}]*messageLength/, [], '<textarea maxLength={LIMITS.messageLength} />'],
  ['mark a card change through changeMarks (R-108)', PAGE, /\\u000[1-3]|\\x0[1-3]/, ['client/src/diff.ts', 'client/src/components/Markdown.tsx'], "'\\u0001'"],
  ['take a team’s chats through channelsOf (D-312)', PAGE, /Object\.values\([^)\n]*conversations\)\.(filter|find|some)\([^\n]*projectId/i, ['client/src/store.ts'], 'Object.values(s.conversations).filter((c) => c.projectId === id)'],
  ['open and seal a doc through keyring.openDoc and sealDoc (D-351)', PAGE, /\b(decryptDoc|encryptDoc)\b/, ['client/src/e2ee/keyring.ts'], 'await decryptDoc(key, sign, meta, envelope)'],
  ['read a card’s old status words through readCard (D-150)', ALL, /['"`](Planned|In progress)\b/, [], "status === 'In progress'"],
  ['mark who opened a card only in docs.ts (D-150)', ALL, /\bopened:\s*true\b/, ['client/src/docs.ts'], '{ text, pos, opened: true }'],
  ['copyOf is only Copy as Markdown (D-191)', ALL, /\bcopyOf\b/, ['shared/board.ts', 'client/src/components/BoardView.tsx'], 'copyOf(column, texts)'],
  ['use Web Crypto through shared/e2ee.ts (D-014)', [...PAGE, 'shared/'], /crypto\.subtle\b|\bsubtle\(\)\./, ['shared/e2ee.ts'], 'crypto.subtle.decrypt(alg, key, data)'],
  ['open messages through unseal (D-259)', PAGE, /\bdecryptContent\(/, ['client/src/e2ee/unseal.ts', 'client/src/e2ee/unseal.worker.ts', 'client/src/sw.ts'], 'await decryptContent(key, signKey, meta, envelope)'],
  ['make, share and open chat keys through the keyrings (D-277)', ALL, /\b(newChatKeyBytes|wrapChatKey|unwrapChatKey|openChatKeyBytes)\(/, ['shared/e2ee.ts', 'shared/keyring.ts', 'client/src/e2ee/keyring.ts'], 'wrapChatKey(raw, self, member, keyId, id)'],
  ['pin changed keys through codes.ts, which asks for the code first (D-110)', PAGE, /keyring\.trust\(/, ['client/src/chat/codes.ts'], 'await keyring.trust(user)'],
  ['never answer upgrade_required: a page from before #801 then sends the password (D-019)', ['server/'], /upgrade_required/, [], "'upgrade_required'"],
  ['keep private keys in the settings, never in git (D-054)', [''], /-----BEGIN [A-Z ]*PRIVATE KEY-----/, [], '-----BEGIN PRIVATE KEY-----'],
  ['put every table in the webchat schema (D-006)', ['server/'], /CREATE\s+(UNLOGGED\s+|TEMP(ORARY)?\s+)?TABLE\s+(IF\s+NOT\s+EXISTS\s+)?(?!IF\b)(?!webchat\.)\w/, [], 'CREATE TABLE IF NOT EXISTS public.notes (id INTEGER)'],
  ['count a sign-in attempt before it runs, not on finish (D-068)', ['server/'], /\.(on|once)\(\s*['"]finish['"]/, [], "res.on('finish', count)"],
  ['check a password only under /api/auth, with limitAuth and limitName (D-306)', ['server/'], /\bverifyPassword\b/, ['server/auth.ts', 'server/api/auth.ts'], 'verifyPassword(authKey, hash)'],
  ['write messages through insertMessage, which locks the chat first (D-048)', ['server/'], /INSERT INTO webchat\.messages/, ['server/db/messages.ts'], 'INSERT INTO webchat.messages (id)'],
  ['never change a chat’s type or project_id: every device would refuse it (D-312)', ['server/'], /UPDATE webchat\.conversations SET(?:(?!WHERE)[^'"`])*\b(type|project_id)\s*=/, [], 'UPDATE webchat.conversations SET project_id = $1'],
  ['start no child process: the service is sandboxed (D-164)', ['server/', 'shared/'], /(from\s+|import\(\s*|require\(\s*)['"](node:)?child_process['"]/, [], "import { spawn } from 'node:child_process';"],
  ['put a new secret in the settings, never in webchat.meta, which every dump copies (D-284)', ['server/'], /claimMeta\(\s*'(?!(invite_code|kdf_salt|vapid_keys|files_secret)')/, [], "claimMeta('cron_secret', value)"],
  ['make the server through createServer in helpers.ts, or Node cuts off a slow upload (D-077)', ['server/'], /\bhttp\.createServer\(/, ['server/api/helpers.ts'], 'const server = http.createServer(app);'],
  ['name the app’s address only in policy.ts (D-168)', ALL, /https:\/\/[\w.-]+\.ts\.net/, ['desktop/policy.ts'], 'https://webchat.example.ts.net'],
  ['policy.ts imports no Electron, so tests can read it (D-168)', ['desktop/policy.ts'], /^\s*import\s+(?!type\b)[^;]*['"]electron['"]|require\(\s*['"]electron['"]\)/, [], "import { app } from 'electron';"],
  ['keep context isolation and the sandbox (D-168)', ['desktop/'], /nodeIntegration:\s*true|(contextIsolation|sandbox|webSecurity):\s*false/, [], 'nodeIntegration: true'],
  ['import electron-updater at the first check, or the window opens late (D-224)', ['desktop/'], /^\s*import\s+(?!type\b)[^;]*['"]electron-updater['"]/, [], "import updater from 'electron-updater';"],
  ['the main process checks in and reads for no page (D-234)', ['desktop/'], /\/api\/sync|shared\/e2ee/, [], "from '../shared/e2ee.ts'"],
  ['close the window with close(), never destroy(), except after a failed load: the page may refuse the unload, and hands over in it (D-234)', ['desktop/'], /(?<!offlinePage\(origin\)\);\s+else )\b(main|window)[?!]?\.destroy\(/, [], 'window.destroy();'],
  ['ask webchat:start and webchat:keep with sendSync: an unload waits for nothing else (D-234)', ['desktop/preload.cts'], /\b(invoke|send)\(\s*['"]webchat:(start|keep)['"]/, [], "send('webchat:keep', state)"],
  ['import nothing that never ships (D-058)', APP, /(from|import\()\s*['"](\.\.\/)+(docs|test|scripts|deploy)\//, [], "from '../../test/person.ts'"],
  ['upload to a release through release-upload.sh, which tries again', ['.github/', 'scripts/', 'desktop/'], /gh release upload/, ['scripts/release-upload.sh'], 'gh release upload "$TAG" file'],
  ['run pull requests on GitHub’s runners only (D-211)', ['.github/'], /self-hosted/, [], 'runs-on: [self-hosted]'],
  ['the roadmap takes no union driver, since its entries move (D-076)', ['.gitattributes'], /^docs\/roadmap\.md\s.*merge=union/, [], 'docs/roadmap.md merge=union'],
];

describe('Boundaries that the types cannot hold', () => {
  for (const [says, roots, pattern, allowed, bad] of BOUNDARIES) {
    test(says, () => {
      assert.match(bad, pattern, 'the pattern misses its own example');
      const all = new RegExp(pattern, `${pattern.flags}gm`);
      const hits = files
        .filter((file) => file !== 'test/boundaries.test.ts' && !file.endsWith('.md') && roots.some((root) => file.startsWith(root)) && !allowed.includes(file))
        .flatMap((file) => [...read(file).matchAll(all)].map(({ input, index }) => `${file}:${input.slice(0, index).split('\n').length}`));
      assert.deepEqual(hits, [], says);
    });
  }

  test('a hover style sits behind @media (hover: hover), or it sticks after a tap (D-053)', () => {
    const guarded = /@media[^{]*\(hover: hover\)[^{]*\{([^{}]*\{[^{}]*\})*[^{}]*\}/g;
    for (const file of stylesheets) {
      assert.doesNotMatch(read(file).replace(guarded, ''), /:hover/, file);
    }
  });

  test('settings that nothing else would miss', () => {
    assert.match(read('client/src/styles/chat.css'), /\.chat > \.messages \{[^}]*contain: strict;/, 'each key typed would lay out every message (D-259)');
    assert.match(read('vite.config.ts'), /browserTargets = \[.*'safari15\.4', 'ios15\.4'/, 'the README promises iOS 15.4 (D-052)');
    assert.match(read('server/app.ts'), /Content-Security-Policy/, 'D-009');
    assert.deepEqual(JSON.parse(read('package.json')).allowScripts, { esbuild: false, fsevents: false }, 'D-013');
    const { packages } = JSON.parse(read('desktop/package-lock.json')) as { packages: Record<string, { dependencies?: Record<string, string>; hasInstallScript?: boolean }> };
    assert.match(packages['node_modules/app-builder-lib']!.dependencies!.tar!, /^\^7/, 'electron-builder no longer asks for tar 7: drop the tar override of desktop/package.json');
    assert.deepEqual(Object.keys(packages).filter((name) => packages[name]!.hasInstallScript), ['node_modules/electron-winstaller'], 'tar 8 breaks node-gyp, so the app takes no native module while the override stands');
  });

  test('a cache of promises drops one that failed, or a single error is the answer until it expires', () => {
    for (const file of files.filter((name) => APP.some((root) => name.startsWith(root)))) {
      for (const [, name] of read(file).matchAll(/(\w+) = new Map<.*?Promise<(?!void|unknown)/g)) {
        assert.match(read(file), new RegExp(`\\.(catch|finally)\\(\\(\\) => (this\\.)?${name}\\.delete\\(`), `${file}: ${name}`);
      }
    }
  });

  test('the design kit’s guide names only variables and classes that the stylesheets have', () => {
    const guide = read('.design-sync/conventions.md');
    const css = stylesheets.map(read).join('\n');
    const names = [...[...guide.matchAll(/`(--[\w-]+)`/g)].map((m) => `${m[1]}:`), ...[...guide.matchAll(/^- `([a-z][\w-]+)`:/gm)].map((m) => `.${m[1]}`)];
    assert.ok(names.length > 20);
    assert.deepEqual(names.filter((name) => !css.includes(name)), []);
  });

  test('every message to the desktop app’s main process checks who sent it (D-168)', () => {
    const handlers = read('desktop/main.ts').split(/^(?=ipcMain\.)/m).slice(1).map((part) => part.split(/^\}\);/m)[0]!);
    assert.ok(handlers.length > 0);
    assert.deepEqual(handlers.filter((body) => !body.includes('mayBridge(')).map((body) => body.split('\n')[0]), []);
  });

  test('the workflows keep what the merge queue and the release need', () => {
    const flow = (name: string) => read(`.github/workflows/${name}.yml`);
    const jobs = (name: string) => flow(name).split(/^jobs:\n/m)[1]!.split(/^ {2}(?=[\w-]+:$)/m).slice(1).map((body) => ({ name: body.split(':')[0]!, body }));
    for (const name of ['ci', 'overlap']) assert.match(flow(name), /^ {2}merge_group:/m, `${name} is required, so the queue waits for it (D-204)`);
    const checks = jobs('ci').find((job) => job.name === 'checks')!.body;
    assert.match(checks, /if: always\(\)/, 'a skipped required check counts as passed (D-270)');
    for (const { name } of jobs('ci')) if (name !== 'checks') assert.match(checks, new RegExp(`needs: \\[.*\\b${name}\\b`), `checks must need ${name} (D-270)`);
    const publish = jobs('release-please').find((job) => job.name === 'publish')!.body;
    for (const { name, body } of jobs('release-please')) {
      if (name !== 'release-please') assert.match(body, /^ {4}permissions:/m, `${name} gets no permission that it does not name (D-282)`);
      if (name !== 'publish') assert.match(publish, new RegExp(`needs: \\[.*\\b${name}\\b`), `publish must wait for ${name} (D-209)`);
    }
    for (const file of files.filter((name) => name.startsWith('.github/workflows/') && read(name).includes('pull_request_target:'))) {
      assert.doesNotMatch(read(file), /actions\/checkout/, `${file} runs with the secrets, so it checks out nothing (D-205)`);
    }
  });
});
