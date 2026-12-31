import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, test, type TestContext } from 'node:test';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FakeElement, local } from './fakeBrowser.ts';
import './fakeDisk.ts';

Object.assign(globalThis, { React });

const clientStore = '../client/src/store.ts';
const sidebar = '../client/src/components/Sidebar.tsx';
const chatView = '../client/src/components/ChatView.tsx';
const tabsModule = '../client/src/components/Tabs.tsx';
const docView = '../client/src/components/DocView.tsx';
const viewport = '../client/src/viewport.ts';
const imageLightbox = '../client/src/ui/ImageLightbox.tsx';
const pullDetails = '../client/src/components/PullDetails.tsx';
const lazilyModule = '../client/src/lazily.tsx';
const githubModule = '../client/src/github.ts';
const projectDialogs = '../client/src/components/ProjectDialogs.tsx';
const preactModule = '../client/src/preact.ts';
const alertsModule = '../client/src/components/Alerts.tsx';
const { actions, store } = await import(clientStore);
const { Rail, Sidebar } = await import(sidebar);
const { Checks, Files, MergeBox, PullDetails, ReviewBox } = await import(pullDetails);
const { ChatView, FileBubble } = await import(chatView);
const { showRoute } = await import(tabsModule);
const { fitPaper } = await import(docView);
const { sendsOnKey } = await import(viewport);
const { ImageLightbox, zoomStep } = await import(imageLightbox);
const { lazily } = await import(lazilyModule);
const { startGithub } = await import(githubModule);
const { LinkHelp, NewChannelDialog, NewDocDialog } = await import(projectDialogs);
await import(preactModule);
const preact = 'preact';
const { render: draw } = await import(preact);
const { openFromNotification, Toasts, UrgentAlert } = await import(alertsModule);
const dialogModule = '../client/src/ui/Dialog.tsx';
const { Dialog, askAboutTypedText } = await import(dialogModule);
const boardView = '../client/src/components/BoardView.tsx';
const { BoardView } = await import(boardView);
const confirmHost = '../client/src/components/ConfirmHost.tsx';
const { ConfirmHost } = await import(confirmHost);
const clientApi = '../client/src/api.ts';
const { api } = await import(clientApi);
const clientKeyring = '../client/src/e2ee/keyring.ts';
const { keyring } = await import(clientKeyring);
const newChatDialog = '../client/src/components/NewChatDialog.tsx';
const { NewChatDialog } = await import(newChatDialog);
const { RenameDialog } = await import(docView);
const launcher = '../client/src/components/Launcher.tsx';
const { Launcher } = await import(launcher);
const tabStrip = '../client/src/components/Tabs.tsx';
const { TabStrip } = await import(tabStrip);

const ME = 1;
const BO = 2;
const now = Date.now();
const message = (id: number, senderId: number, clientId: string) => ({
  id,
  conversationId: 9,
  senderId,
  clientId,
  createdAt: now,
  security: 'encrypted',
  text: '',
});

beforeEach(() => {
  store.set((s: object) => ({
    ...s,
    me: { id: ME, username: 'ann', displayName: 'Ann' },
    users: { [BO]: { id: BO, username: 'bo', displayName: 'Bo' } },
    conversations: { 9: { id: 9, type: 'direct', members: [{ userId: ME }, { userId: BO }], unread: 0, muted: false } },
    messages: {},
    historyComplete: {},
    docs: {},
    pending: {},
  }));
});

test('a narrow window cuts off no button or word (K-444, K-446)', () => {
  const board = fs.readFileSync('client/src/styles/board.css', 'utf8');
  assert.match(board, /\n  \.board-head \{\n    flex-wrap: wrap;\n  \}/);
  assert.match(board, /\n\.peek-title \{[^}]*overflow-wrap: anywhere;/);
  assert.match(fs.readFileSync('client/src/components/BoardView.module.css', 'utf8'), /\.heading \{[^}]*overflow-wrap: anywhere;/);
});

test('a quote leads to its original while that may still load, and is plain words once the chat holds no such message (K-492)', () => {
  const reply = { ...message(5, BO, 'r1'), kind: 'message', text: 'Yes', replyTo: { id: 1, senderId: ME, text: 'Are you there?' } };
  const leads = (historyComplete: boolean) => {
    store.set((s: object) => ({ ...s, messages: { 9: [reply] }, reactions: {}, historyComplete: { 9: historyComplete } }));
    const html = renderToStaticMarkup(React.createElement(ChatView, { conversation: store.get().conversations[9], onAddPeople: () => {}, onMembers: () => {} }));
    assert.match(html, /Are you there\?/);
    return html.includes('Show the original message');
  };
  assert.deepEqual([leads(false), leads(true)], [true, false]);
});

test('an address opens no doc by a name that every object has (K-496)', () => {
  store.set((s: object) => ({ ...s, docs: { d1: { id: 'd1', conversationId: 9 } } }));
  const open = (id: string) => (showRoute({ kind: 'doc', id }), store.get().docOpen);
  assert.deepEqual(['d1', 'toString', 'constructor', '__proto__'].map(open), ['d1', null, null, null]);
});

test('the Enter that ends a word of an input method sends nothing, also in Safari, which says so only by its code (K-503)', () => {
  const { window: page } = globalThis as unknown as { window: { matchMedia: unknown } };
  const { matchMedia } = page;
  page.matchMedia = () => ({ matches: false });
  const sends = (isComposing: boolean, keyCode: number) => sendsOnKey({ key: 'Enter', shiftKey: false, keyCode, nativeEvent: { isComposing } });
  assert.deepEqual([sends(false, 13), sends(true, 229), sends(false, 229)], [true, false, false]);
  page.matchMedia = matchMedia;
});

test('on paper only a table that is wider than the page breaks its words, and a wide formula is smaller (K-493)', () => {
  const table = (narrowest: number) => {
    const marks = new Set<string>();
    const style = { width: '' };
    return { marks, style, classList: { toggle: (name: string, on: boolean) => (on ? marks.add(name) : marks.delete(name)) }, get offsetWidth() { return style.width === 'min-content' ? narrowest : 5000; } };
  };
  const [fits, wide] = [table(600), table(900)];
  const page = (globalThis as unknown as { document: { querySelectorAll: unknown } }).document;
  const { querySelectorAll } = page;
  const formula = (narrowest: number) => ({ fit: '', style: { width: '', setProperty(_: string, value: string) { made.get(this)!.fit = value; } }, get scrollWidth() { return this.style.width === 'min-content' ? narrowest : 5000; } });
  const formulas = [formula(300), formula(1285)];
  const made = new Map(formulas.map((f) => [f.style as object, f]));
  page.querySelectorAll = (what: string) => (what.includes('math') ? formulas : [fits, wide]);
  fitPaper();
  assert.deepEqual(formulas.map((f) => Number(f.fit).toFixed(2)), ['1.00', '0.50']);
  page.querySelectorAll = querySelectorAll;
  assert.deepEqual([fits, wide].map((t) => [...t.marks]), [[], ['is-wide']]);
  assert.deepEqual([fits, wide].map((t) => t.style.width), ['', '']);
});

test('back from GitHub, the repositories dialog says why one cannot be linked, or to install the app (K-178)', (t) => {
  t.mock.method(globalThis, 'fetch', () => new Promise(() => {}));
  const back = (result: string) => {
    Object.assign(globalThis, { location: { search: `?github=${result}&project=7` }, history: { replaceState: () => {} } });
    store.set((s: object) => ({ ...s, projects: { 7: { id: 7 } }, reposFor: null }));
    startGithub(() => false)();
    const { reposFor, reposLeftOut } = store.get();
    assert.equal(reposFor, 7, 'the dialog opens');
    return renderToStaticMarkup(React.createElement(LinkHelp, { leftOut: reposLeftOut }));
  };
  assert.match(back('repos-left-out'), /app is installed on a repository that you cannot link.*admin or maintainer.*Ask for that role, or make someone who has it the owner/);
  assert.match(back('repos'), /First install the WebChat app/);
});

test('back from GitHub, only a result that WebChat knows shows a notice (K-269)', (t) => {
  t.mock.method(globalThis, 'fetch', () => new Promise(() => {}));
  const notices = (result: string) => {
    Object.assign(globalThis, { location: { search: `?github=${result}&project=8` }, history: { replaceState: () => {} } });
    store.set((s: object) => ({ ...s, toasts: [] }));
    startGithub(() => false)();
    return store.get().toasts.map((toast: { title: string }) => toast.title);
  };
  assert.deepEqual(notices('connected'), ['GitHub connected']);
  for (const result of ['nobody-knows', ...Object.getOwnPropertyNames(Object.prototype)]) assert.deepEqual(notices(result), [], result);
});

test('a toast shows all of a reason, long enough to read it, and a preview of what someone wrote on one line (K-177)', (t) => {
  const css = fs.readFileSync('client/src/styles/chat.css', 'utf8');
  const cut = [...css.matchAll(/([^{}]*toast[^{}]*)\{[^{}]*white-space: nowrap/g)].map((m) => m[1]!.trim());
  assert.deepEqual(cut, ['.toast-preview'], 'only a preview stays on one line');

  t.mock.timers.enable({ apis: ['setTimeout'] });
  const body = 'Your files fill your share of this server, 225 MB. Try again when older ones expire.';
  const shows = (toast: object) => {
    store.set((s: object) => ({ ...s, toasts: [] }));
    actions.addToast({ conversationId: 9, title: 'Ann', body, ...toast });
    const tag = /<span[^>]*>/.exec(renderToStaticMarkup(React.createElement(Toasts)))![0];
    let seconds = 0;
    for (; store.get().toasts.length; seconds++) t.mock.timers.tick(1000);
    return { tag, seconds };
  };
  assert.deepEqual(shows({}), { tag: '<span>', seconds: 7 });
  assert.deepEqual(shows({ body: 'Slow down a little.' }), { tag: '<span>', seconds: 5 });
  assert.deepEqual(shows({ preview: true }), { tag: '<span class="toast-preview">', seconds: 5 });
});

describe("The places' dots in client/src/components/Sidebar.tsx", () => {
  test('an unread message in a direct chat dots Chats, and one in a channel dots Team', () => {
    const dots = () => [...renderToStaticMarkup(React.createElement(Rail, { onSettings: () => {} })).matchAll(/rail-dot accent".*?rail-label">(\w+)</g)].map(([, place]) => place);
    const unread = (direct: number, channel: number) =>
      store.set((s: object) => ({
        ...s,
        projects: { 5: { id: 5, name: 'Capstone', ownerId: ME, memberIds: [ME, BO] } },
        conversations: {
          9: { id: 9, type: 'direct', members: [{ userId: ME }, { userId: BO }], unread: direct, muted: false },
          10: { id: 10, type: 'channel', projectId: 5, title: 'general', members: [{ userId: ME }, { userId: BO }], unread: channel, muted: false },
        },
      }));
    unread(0, 0);
    assert.deepEqual(dots(), []);
    unread(2, 0);
    assert.deepEqual(dots(), ['Chats']);
    unread(2, 1);
    assert.deepEqual(dots(), ['Chats', 'Team']);
  });
});

describe('Code that loads at first use, in client/src/lazily.tsx', () => {
  test('a pane shows its fallback until its code has loaded, and from then on at once', async () => {
    const Pane = lazily(async () => () => React.createElement('p', null, 'the pane'), React.createElement('i', null, 'empty'));
    assert.equal(renderToStaticMarkup(React.createElement(Pane)), '<i>empty</i>');
    await Pane.load();
    assert.equal(renderToStaticMarkup(React.createElement(Pane)), '<p>the pane</p>');
  });

  test('the page loads code only through it, never under Suspense', () => {
    for (const file of fs.readdirSync('client/src', { recursive: true, encoding: 'utf8' }).filter((name) => /\.tsx?$/.test(name))) {
      assert.doesNotMatch(fs.readFileSync(path.join('client/src', file), 'utf8'), /<Suspense|\blazy\(/, `${file} must load its code through lazily`);
    }
  });
});

describe('Preact in place of React (D-263)', () => {
  test('a field with autoFocus takes the focus each time it appears, a filled textarea with the caret at its start', () => {
    const calls: string[] = [];
    class HTMLTextAreaElement {
      setSelectionRange = (start: number, end: number) => calls.push(`caret ${start}-${end}`);
      focus = () => calls.push('focus');
    }
    Object.assign(globalThis, { HTMLTextAreaElement });
    const refOf = (type: string, props: object) => (React.createElement(type, props) as unknown as { ref?: (field: object | null) => void }).ref;
    refOf('textarea', { autoFocus: true })!(new HTMLTextAreaElement());
    refOf('input', { autoFocus: true })!({ focus: () => calls.push('focus') });
    refOf('input', { autoFocus: true })!(null);
    assert.deepEqual(calls, ['caret 0-0', 'focus', 'focus']);
    assert.ok(!refOf('input', {}), 'a field without it is left alone');
  });

  test('no screen uses what Preact does differently', () => {
    for (const file of fs.readdirSync('client/src', { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.tsx'))) {
      const code = fs.readFileSync(path.join('client/src', file), 'utf8');
      assert.doesNotMatch(code, /\bonSelect=/, `${file}: select fires for a selection only, so a moved caret needs selectionchange`);
      assert.doesNotMatch(code, /spellCheck=\{false\}/, `${file}: false removes the attribute, so write spellCheck="false"`);
      assert.doesNotMatch(code, /onChange=\{\((\w+)\) => \w+\(\1\.slice\(/, `${file}: a field keeps what its handler cut, so limit it with maxLength`);
      assert.doesNotMatch(code, /\{\.\.\.\{[^}]*: ''/, `${file}: Preact sets a true/false attribute as a property, and empty text turns it off, so write true`);
    }
  });
});

describe('Full-screen photo lightbox in client/src/ui/ImageLightbox.tsx', () => {
  test('zoomStep steps through preset levels and clamps at the bounds', () => {
    assert.equal(zoomStep(1, 1), 1.25);
    assert.equal(zoomStep(1, -1), 0.75);
    assert.equal(zoomStep(1.37, 1), 1.5);
    assert.equal(zoomStep(1.37, -1), 1.25);
    assert.equal(zoomStep(5, 1), 5);
    assert.equal(zoomStep(0.5, -1), 0.5);
  });

  test('renders a dialog with filename, zoom controls, safe download link, and autofocus Close button', () => {
    const html = renderToStaticMarkup(
      React.createElement(ImageLightbox, {
        src: 'blob:https://chat.test/photo-1',
        name: 'diagram.png',
        width: 1200,
        height: 800,
        onClose: () => undefined,
      }),
    );
    assert.match(html, /^<dialog\b/);
    assert.match(html, /diagram\.png/);
    assert.match(html, /aria-label="Zoom out"/);
    assert.match(html, /aria-label="Zoom in"/);
    assert.match(html, /aria-label="Fitted to screen"[^>]*disabled/);
    assert.match(html, /href="blob:https:\/\/chat\.test\/photo-1"[^>]*download="diagram\.png"/);
    assert.match(html, /aria-label="Close"[^>]*data-autofocus/);
    assert.match(html, /<img[^>]*src="blob:https:\/\/chat\.test\/photo-1"[^>]*alt="diagram\.png"/);
  });

  test('FileBubble leaves loading and expired photos non-interactive', () => {
    const photo = { id: 'f'.repeat(22), key: 'k'.repeat(43), name: 'snap.jpg', type: 'image/jpeg', size: 2048, preview: 'data:image/png;base64,AA==' };
    const loading = renderToStaticMarkup(React.createElement(FileBubble, { file: photo, sentAt: Date.now() }));
    assert.doesNotMatch(loading, /<button\b/);
    const expired = renderToStaticMarkup(React.createElement(FileBubble, { file: photo, sentAt: Date.now() - 8 * 86_400_000 }));
    assert.doesNotMatch(expired, /<button\b/);
    assert.match(expired, /No longer on the server/);
  });
});

describe('Merge box and review form in client/src/components/PullDetails.tsx (R-37)', () => {
  const details = {
    id: 'PR_21',
    repo: 'acme/app',
    number: 21,
    title: 'Fix range end times',
    url: 'https://github.com/acme/app/pull/21',
    state: 'open' as const,
    draft: false,
    author: 'alice',
    base: 'main',
    branch: 'fix/ranges',
    body: '',
    createdAt: Date.now(),
    additions: 10,
    deletions: 2,
    conflicts: false,
    review: null,
    checks: [],
    checksTotal: 0,
    rollup: null,
    reviews: [],
    requested: [],
    comments: { total: 0, list: [] },
    files: { total: 0, list: [] },
    methods: ['squash' as const],
    autoMerge: false,
    autoMergeBy: null,
    mergeable: true,
    head: 'c'.repeat(40),
    fork: false,
    behind: 0,
    queue: false,
    line: null,
  };
  const noop = () => undefined;

  test('the merge box names a failed or running check that GitHub does not require, and still offers Merge (K-159)', () => {
    const box = (changes: object) => renderToStaticMarkup(React.createElement(MergeBox, { details: { ...details, ...changes }, onReload: noop, onDone: noop }));
    const line = (changes: object) => /<p[^>]*>(.*?)<\/p>/.exec(box(changes))?.[1];
    const passed = 'Every check and review GitHub requires has passed.';
    const failed = 'A check failed. GitHub does not require it and would still merge this.';
    assert.equal(line({ rollup: 'failure', checks: [{ name: 'lint', state: 'failure', url: null }] }), failed);
    assert.equal(line({ rollup: 'failure' }), failed, 'the page gets only the first 50 checks');
    assert.equal(line({ rollup: 'pending' }), 'A check still runs. GitHub does not require it and would still merge this.');
    assert.equal(line({ rollup: 'success' }), passed);
    assert.equal(line({ rollup: null }), passed, 'no checks at all');
    assert.match(line({ rollup: 'failure', mergeable: false })!, /^Checks or reviews still hold it/);
    assert.match(box({ rollup: 'failure' }), /<button type="button" class="btn btn-primary sm">Squash and merge</);
  });

  test('the details say how many checks they leave out (K-293)', () => {
    const says = (listed: number, checksTotal: number) => {
      const checks = Array.from({ length: listed }, (_, i) => ({ name: `check ${i + 1}`, state: 'success', url: null }));
      const html = renderToStaticMarkup(React.createElement(Checks, { details: { ...details, checks, checksTotal } }));
      return /<p[^>]*>(.*?)<\/p>/.exec(html)?.[1]?.replace(/<[^>]*>/g, '');
    };
    assert.equal(says(50, 60), '10 more checks are on GitHub.');
    assert.equal(says(50, 51), '1 more check is on GitHub.');
    assert.equal(says(50, 50), undefined);
    assert.equal(says(0, 0), 'No checks on the newest commit.');
  });

  test('a review and a merge wait for Load again once someone pushed to what the reader opened (K-514)', () => {
    const shows = (opened: string) => [
      renderToStaticMarkup(React.createElement(ReviewBox, { details, opened, own: false, body: '', onBodyChange: noop, onCancel: noop, onReload: noop, onDone: noop })),
      renderToStaticMarkup(React.createElement(MergeBox, { details, opened, onReload: noop, onDone: noop })),
    ];
    const off = (html: string) => [...html.matchAll(/<button([^>]*)>([^<]*)</g)].flatMap(([, how, label]) => (how!.includes(' disabled') ? [label] : []));
    assert.deepEqual(shows(details.head).map(off), [[], []]);
    const pushed = shows('a'.repeat(40));
    assert.deepEqual(pushed.map(off), [['Submit review'], ['Squash and merge', 'Land']]);
    for (const html of pushed) assert.match(html, /Someone pushed to it since you opened it\. Load it again to see the new commits\.[^]*Load again/);
  });

  test('offers Approve, Comment and Request changes on a teammate’s pull request', () => {
    const html = renderToStaticMarkup(
      React.createElement(ReviewBox, { details, own: false, body: '', onBodyChange: noop, onCancel: noop, onReload: noop, onDone: noop }),
    );
    assert.match(html, /Approve/);
    assert.match(html, /Comment/);
    assert.match(html, /Request changes/);
    assert.match(html, /Submit review/);
  });

  test('offers only Comment on the viewer’s own pull request and disables submit until text is written', () => {
    const empty = renderToStaticMarkup(
      React.createElement(ReviewBox, { details: { ...details, author: 'octo' }, own: true, body: '', onBodyChange: noop, onCancel: noop, onReload: noop, onDone: noop }),
    );
    assert.doesNotMatch(empty, /Approve/);
    assert.doesNotMatch(empty, /Request changes/);
    assert.match(empty, /You can only comment on your own pull request/);
    assert.match(empty, /<button type="submit"[^>]*disabled[^>]*>Comment<\/button>/);

    const filled = renderToStaticMarkup(
      React.createElement(ReviewBox, { details: { ...details, author: 'octo' }, own: true, body: 'Ready for another look.', onBodyChange: noop, onCancel: noop, onReload: noop, onDone: noop }),
    );
    assert.match(filled, /<button type="submit"[^>]*>Comment<\/button>/);
    assert.doesNotMatch(filled, /<button type="submit"[^>]*disabled/);
  });

  describe('the changed files (R-40)', () => {
    const [seen, newer] = ['c'.repeat(40), 'd'.repeat(40)];
    const file = (path: string, more = {}) => ({ path, from: null, status: 'modified', additions: 1, deletions: 1, patch: '@@ -1 +1 @@\n-old\n+new', ...more });

    async function shown(pages: Array<{ head: string; next: number | null; files: Array<ReturnType<typeof file>> }>, total: number) {
      const asked: string[] = [];
      const { fetch } = globalThis;
      globalThis.fetch = (async (url: string) => {
        asked.push(url.split('/files')[1]!);
        return Response.json(pages.shift());
      }) as unknown as typeof fetch;
      const root = new FakeElement('main');
      const list = (pages[0]?.files ?? [file('f0.ts')]).map(({ path, additions, deletions }) => ({ path, additions, deletions }));
      let reloads = 0;
      const show = (head: string) => {
        draw(React.createElement(Files, { details: { ...details, head, files: { total, list } }, onReload: () => reloads++ }), root);
      };
      show(seen);
      const settle = async () => {
        for (let i = 0; i < 20; i++) await new Promise(setImmediate);
      };
      const text = () => root.all().map((el) => el.data).join('');
      return {
        asked,
        text,
        show,
        reloads: () => reloads,
        rows: () => root.all().filter((el) => el.localName === 'tr').length,
        async toggle(n: number, open: boolean) {
          const fold = root.all().filter((el) => el.localName === 'details')[n]!;
          Object.assign(fold, { open }).dispatchEvent(new Event('toggle'));
          await settle();
        },
        async press(label: string) {
          root.all().find((el) => el.localName === 'button' && el.firstChild?.data === label)!.click();
          await settle();
        },
        close: () => {
          draw(null, root);
          globalThis.fetch = fetch;
        },
      };
    }

    test('nothing loads before a file opens, one page serves every file in it, and a closed file is not drawn', async () => {
      const page = await shown([{ head: seen, next: null, files: [file('f0.ts'), file('f1.ts')] }], 2);
      assert.deepEqual([page.asked, page.rows()], [[], 0]);
      await page.toggle(0, true);
      assert.deepEqual([page.asked, page.rows()], [['?page=1'], 2]);
      await page.toggle(1, true);
      assert.deepEqual([page.asked, page.rows()], [['?page=1'], 4]);
      await page.toggle(0, false);
      assert.equal(page.rows(), 2);
      page.close();
    });

    test('a new, deleted, renamed, binary and oversized file each say what they are', async () => {
      const files = [
        file('new.ts', { status: 'added' }),
        file('gone.ts', { status: 'removed' }),
        file('here.ts', { status: 'renamed', from: 'there.ts', additions: 0, deletions: 0, patch: null }),
        file('logo.png', { additions: 0, deletions: 0, patch: null }),
        file('bundle.js', { patch: null }),
      ];
      const page = await shown([{ head: seen, next: null, files }], 5);
      for (let i = 0; i < 5; i++) await page.toggle(i, true);
      for (const part of ['new.tsNew', 'gone.tsDeleted', 'here.tsRenamed', 'Renamed from there.ts', 'binary or empty', 'too large']) assert.ok(page.text().includes(part), part);
      assert.equal(page.rows(), 4);
      page.close();
    });

    test('the open diffs share one room, and closing one gives its share back', async () => {
      const patch = `@@ -0,0 +1,900 @@\n${'+const a = 1;\n'.repeat(900)}`;
      const page = await shown([{ head: seen, next: null, files: [file('f0.ts', { patch }), file('f1.ts', { patch })] }], 2);
      await page.toggle(0, true);
      const alone = page.rows();
      assert.ok(alone > 850);
      await page.toggle(1, true);
      assert.ok(page.rows() < 1_100, `${page.rows()} rows`);
      assert.match(page.text(), /The other open files leave no room for the rest/);
      await page.toggle(0, false);
      await page.toggle(1, false);
      await page.toggle(1, true);
      assert.equal(page.rows(), alone);
      page.close();
    });

    test('Show more files loads the page after the listed ones, also before any file opened', async () => {
      const many = Array.from({ length: 50 }, (_, i) => file(`f${i}.ts`));
      const page = await shown([{ head: seen, next: 2, files: many }, { head: seen, next: null, files: [file('last.ts')] }], 51);
      await page.press('Show more files');
      assert.deepEqual(page.asked, ['?page=1', '?page=2']);
      assert.match(page.text(), /last\.ts/);
      assert.doesNotMatch(page.text(), /Show more files/);
      page.close();
    });

    test('code of a newer commit is not shown under the old one: the page says so and loads again', async () => {
      const page = await shown([{ head: newer, next: null, files: [file('f0.ts')] }, { head: newer, next: null, files: [file('f0.ts')] }], 1);
      await page.toggle(0, true);
      assert.equal(page.rows(), 0);
      assert.match(page.text(), /Someone pushed to it since you opened it/);
      await page.press('Load again');
      assert.equal(page.reloads(), 1);
      page.show(newer);
      assert.doesNotMatch(page.text(), /Someone pushed/);
      await page.toggle(0, true);
      assert.equal(page.rows(), 2);
      page.show('e'.repeat(40));
      assert.equal(page.rows(), 2, 'an open diff stays when the details load again by themselves');
      assert.match(page.text(), /Someone pushed to it since you opened it/);
      page.close();
    });

    test('an open file that nothing loads for offers to load it, also after the details did not load again', async () => {
      const moved = { head: newer, next: null, files: [file('f0.ts')] };
      const page = await shown([moved, { ...moved, head: seen }], 1);
      await page.toggle(0, true);
      await page.press('Load again');
      assert.doesNotMatch(page.text(), /Loading…/);
      await page.press('Show the diff');
      assert.deepEqual([page.asked.length, page.rows()], [2, 2]);
      page.close();
    });

    test('a file opened while an answer for the older commit is on its way can still load', async () => {
      const answer = { head: newer, next: null, files: [file('f0.ts')] };
      const page = await shown([answer, answer], 1);
      const first = page.toggle(0, true);
      page.show(newer);
      await Promise.all([first, page.toggle(0, true)]);
      assert.equal(page.asked.length, 1);
      assert.doesNotMatch(page.text(), /Loading…/);
      await page.press('Show the diff');
      assert.equal(page.rows(), 2);
      page.close();
    });

    test('a full page that is also the last one offers no more files', async () => {
      const page = await shown([{ head: seen, next: 2, files: Array.from({ length: 50 }, (_, i) => file(`f${i}.ts`)) }], 50);
      await page.toggle(0, true);
      assert.equal(page.rows(), 2);
      assert.doesNotMatch(page.text(), /Show more files/);
      page.close();
    });

    test("GitHub's refusal shows where the reader looks for the code", async () => {
      const page = await shown([], 1);
      globalThis.fetch = (async () => Response.json({ error: 'GitHub refused it: Not Found.' }, { status: 502 })) as typeof fetch;
      await page.toggle(0, true);
      assert.match(page.text(), /GitHub refused it: Not Found\./);
      assert.equal(page.rows(), 0);
      page.close();
    });
  });
});

test("the browser's Back over a dialog that asks about typed text asks too, and changes the page over any other (K-478)", async () => {
  const root = new FakeElement('main');
  const closed: string[] = [];
  const dialog = (name: string) => React.createElement(Dialog, { key: name, title: name, guardsTypedText: name === 'card', onClose: () => closed.push(name) });
  const type = (n: number) => root.all().filter((el) => el.localName === 'dialog')[n]!.dispatchEvent(new Event('input'));
  const show = async (...names: string[]) => {
    draw(React.createElement('div', null, names.map(dialog)), root);
    for (let i = 0; i < 20; i++) await new Promise(setImmediate);
  };
  assert.equal(askAboutTypedText(), false, 'no dialog');
  await show('card');
  assert.equal(askAboutTypedText(), false, 'nothing typed');
  type(0);
  assert.equal(askAboutTypedText(), true);
  assert.deepEqual(closed, ['card'], 'its own onClose asks about the text');
  await show('card', 'question');
  assert.equal(askAboutTypedText(), true, 'text under the question counts too');
  assert.deepEqual(closed, ['card', 'question']);
  await show('name');
  type(0);
  assert.equal(askAboutTypedText(), false, 'a dialog that never asks stays open over the next page');
  assert.deepEqual(closed, ['card', 'question']);
  await show();
  assert.equal(askAboutTypedText(), false);
});

describe('Shortcuts that work anywhere in the window', () => {
  const page = globalThis as unknown as { dispatchEvent: (event: Event) => boolean; document: object };
  const press = async (key: string, mods: object, target?: object) => {
    const event = Object.assign(new Event('keydown', { cancelable: true }), { key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });
    if (target) Object.defineProperty(event, 'target', { value: target });
    page.dispatchEvent(event);
    await new Promise(setImmediate);
    return event.defaultPrevented;
  };
  const onSystem = (t: TestContext, userAgent: string, open: object[] = []) => {
    const before = Object.getOwnPropertyDescriptor(navigator, 'userAgent');
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: userAgent });
    Object.assign(page.document, { querySelector: () => open[0] ?? null });
    t.after(() => {
      Reflect.deleteProperty(navigator, 'userAgent');
      if (before) Object.defineProperty(navigator, 'userAgent', before);
      Reflect.deleteProperty(page.document, 'querySelector');
    });
  };

  test("the sidebar's shortcuts take Cmd on a Mac and Ctrl elsewhere, and do nothing under an open window (K-428)", async (t) => {
    t.mock.method(globalThis, 'fetch', () => new Promise(() => {}));
    Object.assign(globalThis, { Element: FakeElement });
    store.set((s: object) => ({ ...s, tab: 'projects', boardOpen: null, projects: { 5: { id: 5, name: 'Capstone', ownerId: ME, memberIds: [ME] } }, conversations: { 9: { id: 9, type: 'channel', projectId: 5, title: 'general', members: [{ userId: ME }], unread: 0 } }, activeId: 9 }));
    const root = new FakeElement('main');
    const open: object[] = [];
    onSystem(t, 'Macintosh', open);
    draw(React.createElement(Sidebar, {}), root);
    t.after(() => draw(null, root));
    await new Promise(setImmediate);

    assert.equal(await press('b', { ctrlKey: true }), false, 'Ctrl+B moves the cursor on a Mac');
    assert.equal(store.get().boardOpen, null);
    open.push({});
    assert.equal(await press('b', { metaKey: true }), true);
    assert.equal(store.get().boardOpen, null, 'a window stays open');
    open.pop();
    await press('b', { metaKey: true });
    assert.equal(store.get().boardOpen, 5);
  });

  test('the tab keys of the desktop app take Cmd on a Mac, and switch no tab under an open window (K-428)', async (t) => {
    const open: object[] = [];
    onSystem(t, 'Macintosh', open);
    const root = new FakeElement('header');
    const Watcher = class {
      observe() {}
      disconnect() {}
    };
    Object.assign(globalThis, { ResizeObserver: Watcher });
    local.clear();
    draw(React.createElement(TabStrip), root);
    t.after(() => draw(null, root));
    await new Promise(setImmediate);
    const launched = () => root.all().some((el) => el.localName === 'dialog');

    assert.equal(await press('t', { ctrlKey: true }), false, 'Ctrl+T swaps two letters on a Mac');
    open.push({});
    assert.equal(await press('t', { metaKey: true }), true);
    assert.equal(launched(), false, 'nothing opens over a window');
    open.pop();
    await press('t', { metaKey: true });
    assert.equal(launched(), true);
  });
});

describe('Escape in a window with something open on top, in client/src/ui/Dialog.tsx', () => {
  const escape = () => Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' });

  test('a list that took the key keeps the window open (K-429)', async (t) => {
    const root = new FakeElement('main');
    let closed = 0;
    draw(React.createElement(Dialog, { title: 'New task', onClose: () => closed++ }), root);
    t.after(() => draw(null, root));
    const dialog = root.all().find((el) => el.localName === 'dialog')!;
    const taken = escape();
    taken.preventDefault();
    dialog.dispatchEvent(taken);
    assert.equal(closed, 0);
    dialog.dispatchEvent(escape());
    assert.equal(closed, 1);
  });

  test('a window that the browser closed while its card is being saved opens again', async (t) => {
    const root = new FakeElement('main');
    draw(React.createElement(Dialog, { title: 'New task', busy: true, onClose: () => assert.fail('it is busy') }), root);
    t.after(() => draw(null, root));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const shown = t.mock.method(FakeElement.prototype, 'showModal');
    const dialog = root.all().find((el) => el.localName === 'dialog')!;
    dialog.dispatchEvent(escape());
    Object.assign(dialog, { isConnected: true, open: false }).dispatchEvent(new Event('close'));
    assert.equal(shown.mock.callCount(), 1);
    Object.assign(dialog, { isConnected: false }).dispatchEvent(new Event('close'));
    assert.equal(shown.mock.callCount(), 1, 'one that left the page stays closed');
  });
});

describe('Words typed about a review are not lost without a yes', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
  function page(element: ReturnType<typeof React.createElement>, t: TestContext) {
    const Watcher = class {
      observe() {}
      disconnect() {}
    };
    Object.assign(globalThis, { HTMLTextAreaElement: Watcher, ResizeObserver: Watcher, MutationObserver: Watcher, Element: FakeElement, CSS: { supports: () => true } });
    const root = new FakeElement('main');
    draw(React.createElement('div', null, element, React.createElement(ConfirmHost)), root);
    t.after(() => draw(null, root));
    const text = () => root.all().map((el) => el.data).join('');
    const input = (field: FakeElement, value: string) => {
      Object.assign(field, { value });
      for (let el: FakeElement | null = field; el; el = el.parentNode) el.dispatchEvent(new Event('input'));
    };
    const top = () => root.all().findLast((el) => el.localName === 'dialog') ?? root;
    const button = (words: string) => top().all().find((el) => el.localName === 'button' && el.all().some((child) => child.data === words))!;
    return {
      text,
      button,
      form: () => top().all().find((el) => el.localName === 'form')!,
      fields: () => top().all().filter((el) => ['input', 'textarea'].includes(el.localName) && (el as { type?: string }).type !== 'radio') as Array<FakeElement & { readOnly?: boolean }>,
      async click(words: string) {
        button(words).click();
        await settle();
      },
      async type(field: string, value: string) {
        input(root.all().find((el) => el.localName === field && (el as { type?: string }).type !== 'radio' && (field !== 'input' || (el as { 'aria-label'?: string })['aria-label'] === 'What to change'))!, value);
        await settle();
      },
      async name(value: string) {
        input(root.all().find((el) => el.localName === 'input' && !['radio', 'checkbox', 'search'].includes((el as { type?: string }).type ?? ''))!, value);
        await settle();
      },
      async back() {
        const held = askAboutTypedText();
        await settle();
        return held;
      },
      async close() {
        root.all().find((el) => (el as { 'aria-label'?: string })['aria-label'] === 'Close')!.click();
        await settle();
      },
    };
  }

  async function cardInReview(t: TestContext) {
    t.mock.method(globalThis, 'fetch', () => new Promise(() => {}));
    t.mock.method(api, 'docWords', async () => [{ id: 1, section: 's1', authorId: BO, createdAt: 1, updatedAt: 1, envelope: {} }]);
    t.mock.method(api, 'projectRepos', async () => ({ configured: false, repos: [], choices: [] }));
    t.mock.method(keyring, 'openDoc', async () => ({ text: '### R-1: Do the thing\n\nStatus: In review: acme/app#3.\n\nReview: @ann Review required', pos: 1 }));
    store.set((s: object) => ({
      ...s,
      users: { [BO]: { id: BO, username: 'bo', displayName: 'Bo' } },
      projects: { 5: { id: 5, name: 'Capstone', ownerId: BO, memberIds: [ME, BO] } },
      conversations: { 9: { id: 9, type: 'channel', projectId: 5, title: 'general', members: [{ userId: ME }, { userId: BO }], unread: 0 } },
      docs: { d: { id: 'd', board: 'roadmap', conversationId: 9, name: 'Roadmap', version: 1, createdAt: 1, updatedAt: 1, updatedBy: BO, locks: [] } },
      boardOpen: 5,
      boardCard: 's1',
    }));
    const board = page(React.createElement(BoardView, { project: store.get().projects[5] }), t);
    await settle();
    return board;
  }

  test("the note of Ask for changes on a card asks before the card closes (K-431)", async (t) => {
    const board = await cardInReview(t);
    await board.click('Ask for changes');
    await board.type('input', 'Handle the empty list');
    await board.close();
    assert.match(board.text(), /Discard your note\?/);
    assert.equal(store.get().boardCard, 's1', 'the card stays open');
    await board.click('Discard');
    assert.equal(store.get().boardCard, null);
  });

  test("the browser's Back asks about the note of Ask for changes, and passes a card without one", async (t) => {
    const board = await cardInReview(t);
    await board.click('Ask for changes');
    await board.type('input', 'Handle the empty list');
    await board.click('Cancel');
    assert.equal(await board.back(), false, 'the note is gone already');
    await board.click('Ask for changes');
    await board.type('input', 'Handle the empty list');
    assert.equal(await board.back(), true);
    assert.match(board.text(), /Discard your note\?/);
    assert.equal(store.get().boardCard, 's1', 'the card stays open');
    await board.click('Discard');
    assert.equal(store.get().boardCard, null);
  });

  test('Open pull request asks before the note of Ask for changes goes', async (t) => {
    const board = await cardInReview(t);
    await board.click('Ask for changes');
    await board.type('input', 'Handle the empty list');
    await board.click('Open pull request');
    assert.match(board.text(), /Discard your note\?/);
    assert.equal(store.get().githubOpen, null, 'the board stays');
    await board.click('Discard');
    assert.equal(store.get().githubOpen, 5);
  });

  test('a clicked notification asks before the note of Ask for changes goes, and opens its chat at once without one', async (t) => {
    const board = await cardInReview(t);
    const click = async () => {
      openFromNotification({ data: { type: 'open-conversation', conversationId: 9 } });
      await settle();
    };
    await board.click('Ask for changes');
    await board.type('input', 'Handle the empty list');
    await click();
    assert.match(board.text(), /Leave the open window\?/);
    assert.equal(store.get().activeId, null);
    await board.click('Cancel');
    assert.equal(store.get().activeId, null);
    await board.click('Cancel');
    await click();
    assert.equal(store.get().activeId, 9);
  });

  test('a note does not ask to be discarded while it is being sent, and asks again once that failed', async (t) => {
    const board = await cardInReview(t);
    let fail = () => {};
    t.mock.method(globalThis, 'fetch', () => new Promise((_, no) => (fail = () => no(new Error('offline')))));
    await board.click('Ask for changes');
    await board.type('input', 'Handle the empty list');
    await board.click('Send');
    await board.close();
    assert.doesNotMatch(board.text(), /Discard your note\?/);
    assert.equal(store.get().boardCard, 's1', 'the card stays open');
    for (const words of ['Send', 'Cancel', 'Open pull request']) assert.ok((board.button(words) as { disabled?: boolean }).disabled, words);
    fail();
    await settle();
    assert.match(board.text(), /Cannot reach the server/);
    await board.close();
    assert.match(board.text(), /Discard your note\?/);
  });

  test('a new card does not ask to be discarded while it is being saved, and asks again once that failed', async (t) => {
    let fail = () => {};
    t.mock.method(globalThis, 'fetch', () => new Promise((_, no) => (fail = () => no(new Error('offline')))));
    store.set((s: object) => ({ ...s, projects: { 5: { id: 5, name: 'Capstone', ownerId: ME, memberIds: [ME] } }, conversations: { 9: { id: 9, type: 'channel', projectId: 5, general: true, title: 'general', members: [{ userId: ME }], unread: 0 } }, boardOpen: 5, boardCard: null }));
    const board = page(React.createElement(BoardView, { project: store.get().projects[5] }), t);
    await settle();
    await board.click('New task');
    await board.name('Write the report');
    const cancelIsOff = () => Boolean((board.button('Cancel') as { disabled?: boolean }).disabled);
    assert.equal(cancelIsOff(), false);
    await board.click('Done');
    assert.equal(cancelIsOff(), true);
    for (const field of board.fields()) assert.ok(field.readOnly, 'words typed now would be lost');
    await board.close();
    assert.doesNotMatch(board.text(), /Discard this card\?/);
    assert.equal(await board.back(), true, 'the page stays');
    assert.doesNotMatch(board.text(), /Discard this card\?/);
    fail();
    await settle();
    assert.match(board.text(), /Cannot reach the server/);
    assert.equal(cancelIsOff(), false);
    await board.click('Cancel');
    assert.match(board.text(), /Discard this card\?/);
    await board.click('Discard');
    assert.doesNotMatch(board.text(), /Discard this card\?|Cannot reach the server/);
  });

  const pull = { repo: 'acme/app', number: 7, url: 'https://github.com/acme/app/pull/7', state: 'open', draft: false, author: 'bo', base: 'main', branch: 'f', body: '', createdAt: now, additions: 1, deletions: 0, conflicts: false, review: null, checks: [], checksTotal: 0, rollup: null, reviews: [], requested: [], comments: { total: 0, list: [] }, files: { total: 0, list: [] }, methods: ['squash'], autoMerge: false, autoMergeBy: null, mergeable: true, fork: false, behind: 0, queue: false, line: null };

  test('a pull request review asks before it goes, also with its box folded (K-431)', async (t) => {
    t.mock.method(api, 'githubPull', async () => ({ ...pull, id: 'PR_7', title: 'Add a thing', head: 'c'.repeat(40) }));
    let closed = 0;
    const dialog = page(React.createElement(PullDetails, { pull, onClose: () => closed++ }), t);
    await settle();
    await dialog.click('Review');
    await dialog.type('textarea', 'Ten minutes of remarks');
    await dialog.click('Review');
    await dialog.close();
    assert.match(dialog.text(), /Discard this review\?/);
    assert.equal(closed, 0);
    await dialog.click('Discard');
    assert.equal(closed, 1);
  });

  test('Open the card asks before a typed review goes', async (t) => {
    t.mock.method(api, 'githubPull', async () => ({ ...pull, id: 'PR_7', title: 'Add a thing', head: 'c'.repeat(40) }));
    let peeked = 0;
    const dialog = page(React.createElement(PullDetails, { pull, onClose: () => assert.fail('it closed'), peek: () => peeked++ }), t);
    await settle();
    await dialog.click('Review');
    await dialog.type('textarea', 'Ten minutes of remarks');
    await dialog.click('Open the card');
    assert.match(dialog.text(), /Discard this review\?/);
    assert.equal(peeked, 0);
    await dialog.click('Discard');
    assert.equal(peeked, 1);
  });

  test('a pull request review does not ask to be discarded while it is being sent, and asks again once that failed', async (t) => {
    t.mock.method(api, 'githubPull', async () => ({ ...pull, id: 'PR_7', title: 'Add a thing', head: 'c'.repeat(40) }));
    let fail = () => {};
    t.mock.method(api, 'reviewPull', () => new Promise((_, no) => (fail = () => no(new Error('GitHub is down')))));
    const left = () => assert.fail('it left while the review was being sent');
    const dialog = page(React.createElement(PullDetails, { pull, onClose: left, peek: left }), t);
    await settle();
    await dialog.click('Review');
    await dialog.type('textarea', 'Ten minutes of remarks');
    dialog.form().dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
    await dialog.close();
    assert.doesNotMatch(dialog.text(), /Discard this review\?/);
    assert.ok((dialog.button('Open the card') as { disabled?: boolean }).disabled);
    fail();
    await settle();
    assert.match(dialog.text(), /GitHub is down/);
    await dialog.close();
    assert.match(dialog.text(), /Discard this review\?/);
  });

  const nothing = () => assert.fail('it closed without a yes');
  for (const [name, view] of Object.entries({
    'New team': (onClose: () => void) => React.createElement(NewChatDialog, { initialMode: 'project', onClose }),
    'New channel': (onClose: () => void) => React.createElement(NewChannelDialog, { projectId: 5, onClose }),
    'New doc': (onClose: () => void) => React.createElement(NewDocDialog, { projectId: 5, onClose }),
    'Rename doc': (onClose: () => void) => React.createElement(RenameDialog, { doc: { id: 'd', name: 'Plan' }, onClose }),
  })) {
    test(`${name} asks before a typed name goes, and closes at once without one (K-443)`, async (t) => {
      store.set((s: object) => ({ ...s, projects: { 5: { id: 5, name: 'Capstone', ownerId: ME, memberIds: [ME] } }, users: {}, conversations: {} }));
      let closed = 0;
      let close = () => void closed++;
      const empty = page(view(() => close()), t);
      await settle();
      await empty.close();
      assert.equal(closed, 1);

      close = nothing;
      const typed = page(view(() => close()), t);
      await settle();
      await typed.name('Thesis');
      await typed.close();
      assert.match(typed.text(), /Discard what you typed\?/);
      close = () => void closed++;
      await typed.click('Discard');
      assert.equal(closed, 2);
    });

    test(`${name} does not ask to be discarded while it is being saved`, async (t) => {
      store.set((s: object) => ({ ...s, projects: { 5: { id: 5, name: 'Capstone', ownerId: ME, memberIds: [ME] } }, users: {}, conversations: { 9: { id: 9, type: 'channel', projectId: 5, general: true, title: 'general', members: [{ userId: ME }], unread: 0 } } }));
      t.mock.method(globalThis, 'fetch', () => new Promise(() => {}));
      for (const work of ['chatOfDoc', 'myKeys']) t.mock.method(keyring, work, () => new Promise(() => {}));
      const saving = page(view(nothing), t);
      await settle();
      await saving.name('thesis');
      if (name === 'New team') await saving.click('Create team');
      else saving.form().dispatchEvent(new Event('submit', { cancelable: true }));
      await settle();
      await saving.close();
      assert.doesNotMatch(saving.text(), /Discard what you typed\?/);
    });
  }
});

describe('The launcher of the desktop app, in client/src/components/Launcher.tsx', () => {
  test('the Enter that ends a composed word opens no row (K-433)', async (t) => {
    store.set((s: object) => ({
      ...s,
      projects: { 5: { id: 5, name: 'Capstone', ownerId: ME, memberIds: [ME] } },
      conversations: { 9: { id: 9, type: 'channel', projectId: 5, general: true, title: 'general', members: [{ userId: ME }], unread: 0 } },
    }));
    const root = new FakeElement('main');
    const opened: string[] = [];
    let keyDown = (_event: object) => {};
    const { createElement } = React;
    Object.assign(globalThis, {
      React: {
        ...React,
        createElement: (type: unknown, props: { onKeyDown?: typeof keyDown } | null, ...children: unknown[]) => {
          if (type === 'input' && props?.onKeyDown) keyDown = props.onKeyDown;
          return (createElement as (...args: unknown[]) => unknown)(type, props, ...children);
        },
      },
    });
    t.after(() => Object.assign(globalThis, { React }));
    draw(createElement(Launcher, { tabKeys: [], onOpen: (pick: { title: string }) => opened.push(pick.title), onClose: () => undefined }), root);
    t.after(() => draw(null, root));
    await new Promise(setImmediate);
    const enter = (isComposing: boolean) => keyDown({ key: 'Enter', metaKey: false, ctrlKey: false, altKey: false, currentTarget: { selectionStart: 0 }, nativeEvent: { isComposing }, preventDefault: () => undefined });
    enter(true);
    assert.deepEqual(opened, []);
    enter(false);
    assert.deepEqual(opened, ['Capstone']);
  });
});

describe('The urgent alert, in client/src/components/Alerts.tsx', () => {
  test('opens as a modal window of its own, so it shows above one that is open, and Escape leaves it (K-435)', async (t) => {
    const modal: string[] = [];
    t.mock.method(FakeElement.prototype, 'showModal', function (this: FakeElement) {
      modal.push(this.localName);
    });
    store.set((s: object) => ({ ...s, urgent: [{ id: 5, conversationId: 9, senderId: BO, createdAt: now, text: 'Server is down', security: 'encrypted' }] }));
    const root = new FakeElement('main');
    draw(React.createElement(UrgentAlert), root);
    t.after(() => {
      draw(null, root);
      store.set((s: object) => ({ ...s, urgent: [] }));
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(modal, ['dialog']);
    const escape = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' });
    const alert = root.all().find((el) => el.localName === 'dialog')!;
    alert.dispatchEvent(escape);
    assert.equal(escape.defaultPrevented, true);
    Object.assign(alert, { isConnected: true, open: true }).dispatchEvent(new Event('close'));
    assert.deepEqual(modal, ['dialog'], 'it is open still');
    Object.assign(alert, { open: false }).dispatchEvent(new Event('close'));
    assert.deepEqual(modal, ['dialog', 'dialog'], 'the browser closed it, so it opens again');
    Object.assign(alert, { isConnected: false }).dispatchEvent(new Event('close'));
    assert.equal(modal.length, 2, 'one that left the page stays closed');
  });

  test('Open chat asks first when a window under it holds typed words (K-435)', async (t) => {
    const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
    t.mock.method(globalThis, 'fetch', () => new Promise(() => {}));
    const { document } = globalThis as unknown as { document: { querySelectorAll?: unknown } };
    const real = document.querySelectorAll;
    const field = { value: 'Total is wrong' };
    document.querySelectorAll = () => [field];
    store.set((s: object) => ({ ...s, activeId: null, conversations: { 9: { id: 9, type: 'channel', projectId: 5, title: 'general', members: [{ userId: ME }, { userId: BO }], unread: 0 } }, urgent: [{ id: 5, conversationId: 9, senderId: BO, createdAt: now, text: 'Server is down', security: 'encrypted' }] }));
    const root = new FakeElement('main');
    draw(React.createElement('div', null, React.createElement(UrgentAlert), React.createElement(ConfirmHost)), root);
    t.after(() => {
      draw(null, root);
      document.querySelectorAll = real;
      store.set((s: object) => ({ ...s, urgent: [] }));
    });
    const click = async (words: string) => {
      root.all().find((el) => el.localName === 'button' && el.all().some((child) => child.data === words))!.click();
      await settle();
    };
    await settle();
    await click('Open chat');
    assert.ok(root.all().some((el) => el.data === 'Leave the open window?'));
    assert.notEqual(store.get().activeId, 9);
    await click('Leave');
    assert.equal(store.get().activeId, 9);
  });

  test('Open chat asks first when the words are in no visible field, as in a preview', async (t) => {
    const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
    t.mock.method(globalThis, 'fetch', () => new Promise(() => {}));
    const { document } = globalThis as unknown as { document: { querySelectorAll?: unknown } };
    const real = document.querySelectorAll;
    document.querySelectorAll = () => [];
    store.set((s: object) => ({ ...s, activeId: null, conversations: { 9: { id: 9, type: 'channel', projectId: 5, title: 'general', members: [{ userId: ME }, { userId: BO }], unread: 0 } }, urgent: [{ id: 5, conversationId: 9, senderId: BO, createdAt: now, text: 'Server is down', security: 'encrypted' }] }));
    const root = new FakeElement('main');
    draw(React.createElement('div', null, React.createElement(Dialog, { title: 'New task', guardsTypedText: true, onClose: () => undefined }), React.createElement(UrgentAlert), React.createElement(ConfirmHost)), root);
    t.after(() => {
      draw(null, root);
      document.querySelectorAll = real;
      store.set((s: object) => ({ ...s, urgent: [] }));
    });
    await settle();
    root.all().find((el) => el.localName === 'dialog')!.dispatchEvent(new Event('input'));
    root.all().find((el) => el.localName === 'button' && el.all().some((child) => child.data === 'Open chat'))!.click();
    await settle();
    assert.ok(root.all().some((el) => el.data === 'Leave the open window?'));
    assert.notEqual(store.get().activeId, 9);
  });
});
