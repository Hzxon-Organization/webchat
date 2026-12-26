import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, test } from 'node:test';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import './fakeBrowser.ts';

Object.assign(globalThis, { React });

const clientStore = '../client/src/store.ts';
const agentAsks = '../client/src/components/AgentAsks.tsx';
const sidebar = '../client/src/components/Sidebar.tsx';
const harnessPicker = '../client/src/components/HarnessPicker.tsx';
const agentBrief = '../client/src/components/AgentBrief.tsx';
const sessionSteps = '../client/src/components/SessionSteps.tsx';
const agentThread = '../client/src/components/AgentThread.tsx';
const chatView = '../client/src/components/ChatView.tsx';
const imageLightbox = '../client/src/ui/ImageLightbox.tsx';
const appearanceModule = '../client/src/appearance.ts';
const settingsDialog = '../client/src/components/SettingsDialog.tsx';
const pullDetails = '../client/src/components/PullDetails.tsx';
const lazilyModule = '../client/src/lazily.tsx';
const githubModule = '../client/src/github.ts';
const projectDialogs = '../client/src/components/ProjectDialogs.tsx';
const preactModule = '../client/src/preact.ts';
const alertsModule = '../client/src/components/Alerts.tsx';
const { actions, store } = await import(clientStore);
const { AgentAsks, QuestionForm } = await import(agentAsks);
const { Rail } = await import(sidebar);
import { readEfforts } from '../shared/e2ee.ts';
import { commandName } from '../shared/command.ts';
const { modelName, offered, effortsOf, ModelPicker, visibleModels } = await import(harnessPicker);
const { noSeat, seatsOf } = await import(agentBrief);
const { SessionSteps } = await import(sessionSteps);
const { Checks, MergeBox, ReviewBox } = await import(pullDetails);
const { Box } = await import(agentThread);
const { FileBubble } = await import(chatView);
const { ImageLightbox, zoomStep } = await import(imageLightbox);
const { appearance, OPTIONS, setAppearance } = await import(appearanceModule);
const { SettingsDialog } = await import(settingsDialog);
const { lazily } = await import(lazilyModule);
const { startGithub } = await import(githubModule);
const { LinkHelp } = await import(projectDialogs);
await import(preactModule);
const { Toasts } = await import(alertsModule);

const ME = 1;
const AGENT = 2;
const now = Date.now();
const message = (id: number, senderId: number, clientId: string, ask: object) => ({
  id,
  conversationId: 9,
  senderId,
  clientId,
  createdAt: now,
  security: 'encrypted',
  text: '',
  ask,
});

beforeEach(() => {
  store.set((s: object) => ({
    ...s,
    me: { id: ME, username: 'ann', displayName: 'Ann', agentOwner: null },
    users: { [AGENT]: { id: AGENT, username: 'laptop', displayName: 'Laptop', agentOwner: ME, agentRepos: [] } },
    conversations: { 9: { id: 9, type: 'direct', members: [{ userId: ME }, { userId: AGENT }], unread: 0, muted: false } },
    messages: {},
    pending: {},
  }));
});

describe("An agent's link or connect request in client/src/components/AgentAsks.tsx", () => {
  test('an answer that did not send leaves the request open, so Approve and Decline show again', () => {
    const request = message(1, AGENT, 'r1', { kind: 'link', step: 'request', harness: 'Codex' });
    const answer = message(-now, ME, 'a1', { kind: 'link', step: 'approve', to: 'r1', sentAt: now });
    const shown = (pending?: string) => {
      store.set((s: object) => ({ ...s, messages: { 9: pending ? [request, answer] : [request] }, pending: pending ? { a1: pending } : {} }));
      return renderToStaticMarkup(React.createElement(AgentAsks)).includes('Approve linking Codex');
    };
    assert.equal(shown(), true);
    assert.equal(shown('sending'), false, 'while it sends, it counts as answered');
    assert.equal(shown('failed'), true);
    store.set((s: object) => ({ ...s, messages: { 9: [request, { ...answer, id: 2 }] }, pending: {} }));
    assert.equal(renderToStaticMarkup(React.createElement(AgentAsks)), '', 'once the server has it');
  });
});

test('the form for an agent\'s questions shows one at a time, with Next until the last (D-268)', () => {
  const options = [{ label: 'One', description: '' }, { label: 'Two', description: '' }];
  const form = (...headers: string[]) => {
    const questions = headers.map((header) => ({ header, question: `${header}?`, options }));
    const html = renderToStaticMarkup(React.createElement(QuestionForm, { questions, days: 7, answered: false, isDisabled: false, onAnswer: () => undefined }));
    return { title: /<b>([^<]*)/.exec(html)?.[1], asked: [...html.matchAll(/<p class="qtext">([^<]*)/g)].map((m) => m[1]), buttons: [...html.matchAll(/class="btn[^>]*>([^<]*)/g)].map((m) => m[1]) };
  };
  assert.deepEqual(form('Store', 'Pages'), { title: 'Store · 1 of 2', asked: ['Store?'], buttons: ['Skip', 'Next'] });
  assert.deepEqual(form('Store'), { title: 'Store', asked: ['Store?'], buttons: ['Skip', 'Submit'] });
});

test("a permission card keeps its lines and wraps a long path, in a run's panel as in a session (K-411)", () => {
  for (const [file, card] of [['agents', '.qtext'], ['board', '.run-ask p']]) {
    const css = fs.readFileSync(`client/src/styles/${file}.css`, 'utf8');
    const rule = css.slice(css.indexOf(`\n${card} {`)).split('}')[0];
    assert.match(rule!, /overflow-wrap: anywhere;\n  white-space: pre-wrap;/, card);
  }
});

test("an agent's message box shows its placeholder without an Enter to send hint", () => {
  const box = (canSend: boolean) => /placeholder="([^"]*)"/.exec(renderToStaticMarkup(React.createElement(Box, { name: 'b', placeholder: 'Answer above', canSend, onSend: async () => undefined })))?.[1];
  assert.deepEqual([box(true), box(false)], ['Answer above', 'Answer above']);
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
  test("an agent's unread answer dots Agents, not Chats, whose list leaves its chat out", () => {
    const dots = () =>
      [...renderToStaticMarkup(React.createElement(Rail, { onNotifications: () => {} })).matchAll(/rail-dot (\w+)".*?rail-label">(\w+)</g)].map(
        ([, dot, place]) => `${place} ${dot}`,
      );
    store.set((s: { conversations: Record<number, object> }) => ({ ...s, conversations: { 9: { ...s.conversations[9], unread: 2 } } }));
    assert.deepEqual(dots(), ['Agents warn']);
    const bot = (id: number, kind: string, note: object) => ({ ...message(id, AGENT, `b${id}`, {}), ask: null, kind, bot: { bot: 'b1', ...note } });
    store.set((s: object) => ({ ...s, messages: { 9: [bot(1, 'sync', { kind: 'saved', bot: { id: 'b1' } }), bot(2, 'message', { kind: 'said', name: 'Mira' }), bot(3, 'message', { kind: 'said', name: 'Mira' })] } }));
    assert.deepEqual(dots(), ['Bots warn'], 'what a bot wrote dots Bots alone');
    store.set((s: object) => ({ ...s, messages: {} }));
    store.set((s: { users: object; conversations: object }) => ({
      ...s,
      users: { ...s.users, 3: { id: 3, username: 'bo', displayName: 'Bo', agentOwner: null } },
      conversations: { ...s.conversations, 10: { id: 10, type: 'direct', members: [{ userId: ME }, { userId: 3 }], unread: 1, muted: false } },
    }));
    assert.deepEqual(dots(), ['Chats accent', 'Agents warn']);
  });
});

describe('The model and effort New chat signs, in client/src/components/HarnessPicker.tsx (R-072)', () => {
  test('a pick made for another harness or laptop gives way to a model and effort this one offers', () => {
    const laptopA = [
      { name: 'Codex', models: ['gpt-5-codex'], efforts: { '': ['low', 'high', 'xhigh'] } },
      { name: 'Claude Code', models: ['claude-opus-5-5', 'claude-sonnet-5-5'], efforts: { '': ['low', 'medium', 'high'] } },
    ];
    assert.deepEqual(offered(laptopA, 'Codex', 'gpt-5-codex', 'xhigh'), { model: 'gpt-5-codex', effort: 'xhigh' });
    assert.deepEqual(offered(laptopA, 'Claude Code', 'gpt-5-codex', 'xhigh'), { model: 'claude-opus-5-5', effort: 'medium' }, 'its first model, at medium');
    assert.deepEqual(offered(laptopA, 'Claude Code', 'claude-sonnet-5-5', 'high'), { model: 'claude-sonnet-5-5', effort: 'high' });
    assert.deepEqual(offered(laptopA, 'Codex', undefined, undefined), { model: 'gpt-5-codex', effort: 'low' }, 'its first effort when it has no medium');
    const laptopB = [{ name: 'Hermes' }];
    assert.deepEqual(offered(laptopB, 'Hermes', 'gpt-5-codex', 'high'), { model: undefined, effort: undefined }, 'a harness that lists no models');
    assert.deepEqual(offered(undefined, undefined, 'gpt-5-codex', 'high'), { model: undefined, effort: undefined }, 'before the agent lists its harnesses');
  });

  test('a model shows by its name, never as Default', () => {
    assert.equal(modelName('claude-opus-5-5'), 'Opus 5.5');
    assert.equal(modelName('claude-fable-5-2'), 'Fable 5.2');
    assert.equal(modelName('claude-opus-5'), 'Opus 5');
    assert.equal(modelName('claude-sonnet-5'), 'Sonnet 5');
    assert.equal(modelName('claude-fable-5'), 'Fable 5');
    assert.equal(modelName('claude-haiku-4-5-20251001'), 'Haiku 4.5');
    assert.equal(modelName('claude-opus-5-20251001'), 'Opus 5');
    assert.equal(modelName('gpt-5-codex'), 'gpt-5-codex');
  });

  test('hiddenModels hides unchecked models while keeping new releases visible and never leaving the picker empty', () => {
    const models = ['claude-opus-5-6', 'claude-opus-5-5', 'claude-haiku-5-5'];
    assert.deepEqual(visibleModels(models, ['claude-opus-5-5', 'old-model']), ['claude-opus-5-6', 'claude-haiku-5-5']);
    assert.deepEqual(visibleModels(models, undefined), models);
    assert.deepEqual(visibleModels(models, models), models, 'falls back to the full list when every model is hidden');
    assert.equal(visibleModels(undefined, ['claude-opus-5-5']), undefined);
    const filtered = [{ name: 'Claude Code', models: visibleModels(models, ['claude-opus-5-6']), efforts: { '': ['low', 'medium', 'high'] } }];
    assert.deepEqual(offered(filtered, 'Claude Code', 'claude-opus-5-6', 'high'), { model: 'claude-opus-5-5', effort: 'high' });
  });

  test('models without efforts show no effort choices instead of falling back to efforts[""]', () => {
    const claude = [
      {
        name: 'Claude Code',
        models: ['claude-opus-5-6', 'claude-sonnet-5-5', 'claude-haiku-4-5-20251001'],
        efforts: { '': ['low', 'medium', 'high'], 'claude-opus-5-6': ['low', 'medium', 'high'], 'claude-sonnet-5-5': ['low', 'medium'] },
      },
    ];
    assert.deepEqual(effortsOf(claude, { harness: 'Claude Code', model: 'claude-opus-5-6' }), ['low', 'medium', 'high']);
    assert.deepEqual(effortsOf(claude, { harness: 'Claude Code', model: 'claude-haiku-4-5-20251001' }), []);
    assert.deepEqual(offered(claude, 'Claude Code', 'claude-haiku-4-5-20251001', 'high'), { model: 'claude-haiku-4-5-20251001', effort: undefined });
    assert.deepEqual(effortsOf(claude, { harness: 'Claude Code', model: undefined }), ['low', 'medium', 'high']);

    const explicit = readEfforts({ '': ['low', 'medium'], 'claude-haiku-4-5-20251001': [] });
    assert.deepEqual(explicit, { '': ['low', 'medium'], 'claude-haiku-4-5-20251001': [] }, 'readEfforts keeps explicit empty effort arrays');
    const codex = [{ name: 'Codex', models: ['claude-haiku-4-5-20251001'], efforts: explicit }];
    assert.deepEqual(effortsOf(codex, { harness: 'Codex', model: 'claude-haiku-4-5-20251001' }), []);

    const defaultOnly = [{ name: 'Codex', models: ['gpt-5-codex'], efforts: { '': ['low', 'high'] } }];
    assert.deepEqual(effortsOf(defaultOnly, { harness: 'Codex', model: 'gpt-5-codex' }), ['low', 'high']);

    const html = renderToStaticMarkup(
      React.createElement(ModelPicker, {
        list: claude,
        value: { harness: 'Claude Code', model: 'claude-haiku-4-5-20251001' },
        effort: undefined,
        onPick: () => {},
        onEffort: () => {},
        onClose: () => {},
      }),
    );
    assert.doesNotMatch(html, /role="radio"/);
    assert.match(html, /Claude Code sets its own effort\./);
  });
});

describe("Where a card's brief runs, in client/src/components/AgentBrief.tsx (R-036)", () => {
  test('a linked repository the laptop has a folder of shows once, whatever the case of its name', () => {
    const laptop = (online: boolean, ...repos: string[]) => ({ id: AGENT, online, lastSeen: 0, protocol: 3, agentRepos: repos.map((repo) => ({ repo, online, lastSeen: 0, protocol: 3 })) });
    const where = (agent: object, linked: string[]) => seatsOf(agent, linked).map((s: { repo: string; noFolder?: boolean }) => `${s.repo}${s.noFolder ? ' (clones first)' : ''}`);
    assert.deepEqual(where(laptop(true, 'Hzxon/webChat'), ['Hzxon/webChat']), ['Hzxon/webChat']);
    assert.deepEqual(where(laptop(false, 'Hzxon/webChat'), ['Hzxon/webChat']), ['Hzxon/webChat'], 'while the agent sleeps');
    assert.deepEqual(where(laptop(true, 'hzxon/webchat', 'me/tool'), ['team/app', 'Hzxon/webChat']), ['team/app (clones first)', 'hzxon/webchat', 'me/tool']);
  });

  test('a brief with no seat names the missing repository when the agent is in the team', () => {
    assert.match(noSeat(false, true), /not in this team/);
    assert.match(noSeat(true, true), /links no GitHub repository.*Link one, then start/);
    assert.match(noSeat(true, false), /Ask the team’s owner to link one/, 'only the owner links');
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

describe("A session's steps in client/src/components/SessionSteps.tsx (D-222)", () => {
  test('a command with no description is named by the programs it runs', () => {
    const names: Array<[string, string]> = [
      ['npm test', 'npm test'],
      ['npm run build && git -C /w status', 'npm run build and git'],
      ['cd /w; grep -n "a; b" docs/*.md | cut -c1-80\npython3 -I - <<\'E\'\nimport re\nprint(1)\nE', 'grep and python3'],
      ['cat <<EOF > a.txt\nrm -rf /\nEOF\nls', 'cat and ls'],
      ['CI=1 ./scripts/claim.sh K-1 2>&1 | tail -3', 'claim.sh'],
      ['for f in *.ts; do wc -l "$f"; done # count them', 'wc'],
      ['A=$(git rev-parse HEAD) && grep x a; grep y b', 'git rev-parse and grep'],
      ['ls; cat a; sed -n 1p b; node c.js; head d', 'ls, cat, sed and 2 more'],
      ['cd /w', 'cd'],
      ['"$TOOL"', 'a command'],
    ];
    for (const [command, name] of names) assert.equal(commandName(command), name, command);
  });

  test("only a step still running shows as running, and a step's line never says just Ran a command", () => {
    const shown = (event: object) => renderToStaticMarkup(React.createElement(SessionSteps, { events: [{ at: 1, ...event }], running: true }));
    const ended = shown({ kind: 'command', title: 'npm test', detail: 'ok' });
    assert.ok(ended.includes('Ran npm test') && !/ running"/.test(ended), ended);
    assert.match(shown({ kind: 'read', title: 'sum.js' }), / running"/);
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

describe('Agent text size in client/src/appearance.ts and SettingsDialog.tsx (R-7)', () => {
  test('agentSize defaults to default, sets --agent-size in px, and clears on reset', () => {
    assert.deepEqual(OPTIONS.agentSize, ['default', '12', '13', '14', '15', '16', '17', '18']);
    const props = new Map<string, string>();
    const root = (globalThis as unknown as { document: { documentElement: { dataset: Record<string, string>; style: { setProperty: (k: string, v: string) => void; removeProperty: (k: string) => string } } } }).document.documentElement;
    const prevStyle = root.style;
    root.style = {
      setProperty: (k: string, v: string) => void props.set(k, v),
      removeProperty: (k: string) => (props.delete(k), ''),
    };
    try {
      setAppearance('agentSize', 'default');
      assert.equal(appearance().agentSize, 'default');
      assert.equal(props.has('--agent-size'), false);
      const htmlDefault = renderToStaticMarkup(React.createElement(SettingsDialog, { section: 'appearance', onClose: () => {} }));
      assert.match(htmlDefault, /Agent text size/);
      assert.doesNotMatch(htmlDefault, /Reset agent text size/);

      setAppearance('agentSize', '18');
      assert.equal(appearance().agentSize, '18');
      assert.equal(props.get('--agent-size'), '18px');
      assert.equal(root.dataset.agentSize, '18');
      const htmlSized = renderToStaticMarkup(React.createElement(SettingsDialog, { section: 'appearance', onClose: () => {} }));
      assert.match(htmlSized, /Reset agent text size/);

      setAppearance('agentSize', 'default');
      assert.equal(appearance().agentSize, 'default');
      assert.equal(props.has('--agent-size'), false);
    } finally {
      root.style = prevStyle;
    }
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
    const box = (changes: object) => renderToStaticMarkup(React.createElement(MergeBox, { details: { ...details, ...changes }, onDone: noop }));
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
});
