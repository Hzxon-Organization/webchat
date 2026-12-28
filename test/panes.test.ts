import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, test, type TestContext } from 'node:test';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FakeElement, local } from './fakeBrowser.ts';
import { rows as disk } from './fakeDisk.ts';

Object.assign(globalThis, { React });

const clientStore = '../client/src/store.ts';
const agentAsks = '../client/src/components/AgentAsks.tsx';
const sidebar = '../client/src/components/Sidebar.tsx';
const harnessPicker = '../client/src/components/HarnessPicker.tsx';
const agentBrief = '../client/src/components/AgentBrief.tsx';
const sessionSteps = '../client/src/components/SessionSteps.tsx';
const agentThread = '../client/src/components/AgentThread.tsx';
const chatView = '../client/src/components/ChatView.tsx';
const tabsModule = '../client/src/components/Tabs.tsx';
const docView = '../client/src/components/DocView.tsx';
const viewport = '../client/src/viewport.ts';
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
const { AgentAsks, QuestionCard, QuestionForm } = await import(agentAsks);
const { Rail, Sidebar } = await import(sidebar);
import { readEfforts } from '../shared/e2ee.ts';
import { AGENT_LEVEL, MAX_AGENT_LEVEL, RUN_PICKUP_MS } from '../shared/types.ts';
import { commandName } from '../shared/command.ts';
const { modelName, offered, effortsOf, ModelButton, ModelPicker, visibleModels } = await import(harnessPicker);
const { noSeat, seatsOf } = await import(agentBrief);
const { SessionSteps } = await import(sessionSteps);
const { Checks, Files, MergeBox, PullDetails, ReviewBox } = await import(pullDetails);
const { AgentThread, Box } = await import(agentThread);
const { ChatView, FileBubble, RunCard } = await import(chatView);
const { showRoute } = await import(tabsModule);
const { fitPaper } = await import(docView);
const { sendsOnKey } = await import(viewport);
const { ImageLightbox, zoomStep } = await import(imageLightbox);
const { appearance, OPTIONS, setAppearance } = await import(appearanceModule);
const { SettingsDialog } = await import(settingsDialog);
const { lazily } = await import(lazilyModule);
const { startGithub } = await import(githubModule);
const { LinkHelp, NewChannelDialog, NewDocDialog } = await import(projectDialogs);
await import(preactModule);
const preact = 'preact';
const { render: draw } = await import(preact);
const { Toasts, UrgentAlert } = await import(alertsModule);
const dialogModule = '../client/src/ui/Dialog.tsx';
const { Dialog } = await import(dialogModule);
const sessionControls = '../client/src/components/SessionControls.tsx';
const { SetupButton } = await import(sessionControls);
const boardView = '../client/src/components/BoardView.tsx';
const { BoardView } = await import(boardView);
const confirmHost = '../client/src/components/ConfirmHost.tsx';
const { ConfirmHost } = await import(confirmHost);
const clientApi = '../client/src/api.ts';
const { api } = await import(clientApi);
const clientKeyring = '../client/src/e2ee/keyring.ts';
const { keyring } = await import(clientKeyring);
const agentsView = '../client/src/components/AgentsView.tsx';
const { AgentsView, RenameChat } = await import(agentsView);
const newChatDialog = '../client/src/components/NewChatDialog.tsx';
const { NewChatDialog } = await import(newChatDialog);
const newProject = '../client/src/components/NewProject.tsx';
const { NewProject } = await import(newProject);
const { RenameDialog } = await import(docView);
const launcher = '../client/src/components/Launcher.tsx';
const { Launcher } = await import(launcher);
const tabStrip = '../client/src/components/Tabs.tsx';
const { TabStrip } = await import(tabStrip);
const terminalSessions = '../client/src/components/TerminalSessions.tsx';
const { SessionLists } = await import(terminalSessions);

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
    historyComplete: {},
    docs: {},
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

  test('New project shows only the folder that its own agent asks about since Choose… (K-414)', () => {
    const folder = (id: number, name: string) => message(id, AGENT, `r${id}`, { kind: 'connect', step: 'request', folder: name });
    store.set((s: object) => ({ ...s, messages: { 9: [folder(1, '~/older'), message(2, AGENT, 'r2', { kind: 'link', step: 'request', harness: 'Codex' }), folder(3, '~/thesis')] } }));
    const asked = (agentId: number) => [...renderToStaticMarkup(React.createElement(AgentAsks, { folder: { agentId, after: 1 } })).matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1]);
    assert.deepEqual(asked(AGENT), ['Approve connecting ~/thesis']);
    assert.deepEqual(asked(AGENT + 1), []);
  });
});

test('a narrow window cuts off no button, placeholder or word (K-444, K-445, K-446)', () => {
  const board = fs.readFileSync('client/src/styles/board.css', 'utf8');
  const agents = fs.readFileSync('client/src/styles/agents.css', 'utf8');
  assert.match(board, /\n  \.board-head \{\n    flex-wrap: wrap;\n  \}/);
  assert.match(board, /\n\.peek-title \{[^}]*overflow-wrap: anywhere;/);
  assert.match(fs.readFileSync('client/src/components/BoardView.module.css', 'utf8'), /\.heading \{[^}]*overflow-wrap: anywhere;/);
  assert.match(agents, /\n\.composer-row\.agents-pill textarea:focus \{\n  min-width: 110px;/);
  assert.match(agents, /\n  \.agents-pill \.model-button \{\n    position: static;\n  \}\n\n  \.agents-pill \.model-picker \{\n    right: 0;\n    max-width: 100%;\n  \}/);
});

test('a quote leads to its original while that may still load, and is plain words once the chat holds no such message (K-492)', () => {
  const reply = { ...message(5, AGENT, 'r1', {}), ask: null, kind: 'message', text: 'Yes', replyTo: { id: 1, senderId: ME, text: 'Are you there?' } };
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

test('one ask for terminal sessions shows the list of each coding agent that answered it, and says which one could not be read (R-36)', () => {
  const list = (id: number, to: string, harness: string, title?: string) => ({ ...message(id, AGENT, `l${id}`, undefined as never), sessionList: { to, repo: 'acme/app', harness, sessions: title ? [{ id: `s${id}`, title, at: now }] : [], ...(!title && { failed: true }) } });
  const shows = (...lists: object[]) => {
    store.set((s: object) => ({ ...s, messages: { 9: [list(1, 'a0', 'Claude Code', 'An older ask'), ...lists] } }));
    const html = renderToStaticMarkup(React.createElement(SessionLists, { agent: store.get().users[AGENT], repo: 'acme/app', asked: 'a1' }));
    return ['Asking your agent', 'An older ask', 'Claude Code sessions in acme/app', 'Why are sums off?', 'Codex sessions in acme/app', 'Why is the total wrong?', 'Your agent could not read the sessions of Codex in acme/app.', 'No sessions of'].filter((text) => html.includes(text));
  };
  assert.deepEqual(shows(), ['Asking your agent']);
  assert.deepEqual(shows(list(2, 'a1', 'Claude Code', 'Why are sums off?'), list(3, 'a1', 'Codex', 'Why is the total wrong?')), ['Claude Code sessions in acme/app', 'Why are sums off?', 'Codex sessions in acme/app', 'Why is the total wrong?']);
  assert.deepEqual(shows(list(2, 'a1', 'Claude Code', 'Why are sums off?'), list(3, 'a1', 'Codex')), ['Claude Code sessions in acme/app', 'Why are sums off?', 'Your agent could not read the sessions of Codex in acme/app.']);
});

function watchNothing() {
  const Watcher = class {
    observe() {}
    disconnect() {}
  };
  Object.assign(globalThis, { getSelection: () => '', Element: FakeElement, HTMLTextAreaElement: Watcher, ResizeObserver: Watcher, MutationObserver: Watcher, CSS: { supports: () => true } });
}

test('Skip puts one permission request aside and shows the next, also one that comes later (K-470)', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  watchNothing();
  const root = new FakeElement('main');
  const ask = (n: number) => ({ answered: false, message: { ...message(n, AGENT, `q${n}`, {}), ask: null, text: `run step ${n}`, permit: { kind: 'question', to: 'p1', expires: now + 1000 } } });
  const show = async (...open: object[]) => {
    draw(React.createElement(AgentThread, { thread: { kind: 'question', root: 'p1', conversationId: 9, messages: [{ ...message(1, ME, 'p1', {}), prompt: { kind: 'prompt', sentAt: now } }], added: {}, state: 'asking', open, ask: open[0] }, agentId: AGENT }), root);
    for (let i = 0; i < 20; i++) await new Promise(setImmediate);
  };
  const cards = () => root.all().filter((el) => (el as { class?: string }).class === 'qtext').map((el) => el.firstChild?.data);
  const skip = async (...open: object[]) => {
    root.all().find((el) => el.localName === 'button' && el.firstChild?.data === 'Skip')!.click();
    await show(...open);
  };
  await show(ask(1), ask(2));
  assert.deepEqual(cards(), ['run step 1']);
  await skip(ask(1), ask(2));
  assert.deepEqual(cards(), ['run step 2']);
  await skip(ask(1), ask(2));
  assert.deepEqual(cards(), []);
  await show(ask(1), ask(2), ask(3));
  assert.deepEqual(cards(), ['run step 3']);
  draw(null, root);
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

test('beside a card the harness picker spans the message box, not its button, so the pane cuts off no tab (K-413)', () => {
  const css = fs.readFileSync('client/src/styles/board.css', 'utf8');
  assert.match(css, /\.peek-run \.model-button \{\n    position: static;\n  \}/);
  assert.match(css, /\.peek-run \.model-picker \{\n    right: 0;\n    left: 0;\n    width: auto;/);
});

test('a permission card names each mark that draws nothing or turns the text around, in a run as in a session (K-501)', () => {
  const text = 'Your agent asks your permission to run a command:\nls #\u202e kcab\u200b ✅';
  const question = { ...message(2, AGENT, 'p1', {}), ask: null, text, permit: { kind: 'question', to: 'r1', what: 'run', detail: text, expires: now + 1000 } };
  for (const panel of [true, false]) {
    const thread = { kind: 'question', root: 'r1', conversationId: 9, repo: 'acme/app', messages: [question], ask: { message: question, answered: false }, state: 'waiting', last: now, added: {} };
    const html = renderToStaticMarkup(React.createElement(AgentThread, { thread, agentId: AGENT, panel }));
    assert.match(html, /ls #\[U\+202E\] kcab\[U\+200B\] ✅/);
    assert.doesNotMatch(html, /[\u202e\u200b]/);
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

describe("A session's details in client/src/components/SessionDetails.tsx (R-28)", () => {
  test('say that a chat works in its own copy only once its agent named the branch of one', async () => {
    const sessionDetails = '../client/src/components/SessionDetails.tsx';
    const { SessionDetails } = await import(sessionDetails);
    const shown = (worktree: boolean, about: object) => renderToStaticMarkup(React.createElement(SessionDetails, { thread: { messages: [{ prompt: { kind: 'prompt', ...(worktree && { worktree }) } }], about } }));
    assert.match(shown(true, { own: true, branch: 'agent/fix-the-sums' }), /Works in its own copy.*agent\/fix-the-sums/s);
    assert.doesNotMatch(shown(true, { own: true }), /Works in its own copy/, 'a chat that was refused a copy has none');
    assert.doesNotMatch(shown(false, { own: false, branch: 'main' }), /Works in its own copy/);
  });

  test('offer a pull request only for a chat in its own copy, with an agent that can open one, between turns (R-48)', async () => {
    const sessionDetails = '../client/src/components/SessionDetails.tsx';
    const { SessionDetails } = await import(sessionDetails);
    const shown = ({ worktree = true, state = 'answered', protocol = AGENT_LEVEL.answers | AGENT_LEVEL.publishes, online = true, more = [] as object[], tasks = [] as string[] } = {}) =>
      renderToStaticMarkup(React.createElement(SessionDetails, { repo: 'team/app', agent: { displayName: 'Laptop', protocol, online, lastSeen: 1 }, thread: { state, messages: [{ text: 'Fix it', prompt: { kind: 'prompt', ...(worktree && { worktree }) } }, ...more], about: { branch: 'agent/fix-it', tasks } } }));
    assert.match(shown(), /<button[^>]*>Open a pull request<\/button>/);
    assert.doesNotMatch(shown(), /disabled/);
    for (const other of [{ worktree: false }, { protocol: AGENT_LEVEL.answers }, { state: 'ended' }]) assert.doesNotMatch(shown(other), /pull request/, JSON.stringify(other));
    assert.match(shown({ state: 'working' }), /disabled.*Wait until your agent has answered\./);
    assert.match(shown({ online: false }), /disabled.*Your agent is asleep/);
    assert.match(shown({ tasks: ['npm test'] }), /disabled.*Wait until what runs in the background has ended, or press Stop\./);
    const more = [{ text: 'Opened.', prompt: { kind: 'answer', pull: { repo: 'team/app', number: 7 } } }];
    assert.match(shown({ more }), /href="https:\/\/github\.com\/team\/app\/pull\/7"[^>]*>team\/app#7<.*Publish new commits/);
    assert.match(shown({ more, state: 'ended' }), /team\/app#7/);
    assert.doesNotMatch(shown({ more, state: 'ended' }), /Publish new commits/);
  });
});

test("the browser's Back over a dialog that asks about typed text asks too, and changes the page over any other (K-478)", async () => {
  const dialogModule = '../client/src/ui/Dialog.tsx';
  const { Dialog, holdBack } = await import(dialogModule);
  const root = new FakeElement('main');
  const closed: string[] = [];
  const dialog = (name: string) => React.createElement(Dialog, { key: name, title: name, asks: name === 'card', onClose: () => closed.push(name) });
  const type = (n: number) => root.all().filter((el) => el.localName === 'dialog')[n]!.dispatchEvent(new Event('input'));
  const show = async (...names: string[]) => {
    draw(React.createElement('div', null, names.map(dialog)), root);
    for (let i = 0; i < 20; i++) await new Promise(setImmediate);
  };
  assert.equal(holdBack(), false, 'no dialog');
  await show('card');
  assert.equal(holdBack(), false, 'nothing typed');
  type(0);
  assert.equal(holdBack(), true);
  assert.deepEqual(closed, ['card'], 'its own onClose asks about the text');
  await show('card', 'question');
  assert.equal(holdBack(), true, 'text under the question counts too');
  assert.deepEqual(closed, ['card', 'question']);
  await show('name');
  type(0);
  assert.equal(holdBack(), false, 'a dialog that never asks stays open over the next page');
  assert.deepEqual(closed, ['card', 'question']);
  await show();
  assert.equal(holdBack(), false);
});

describe('What a chat changed, in client/src/components/ChangesDialog.tsx (R-26)', () => {
  type Row = { clientId: string; senderId: number; text: string };

  async function open(more = {}, inThread = false) {
    const changesDialog = '../client/src/components/ChangesDialog.tsx';
    const { ChangesDialog } = await import(changesDialog);
    const root = new FakeElement('main');
    const settle = async () => {
      for (let i = 0; i < 20; i++) await new Promise(setImmediate);
    };
    const rows = (): Row[] => store.get().messages[9] ?? [];
    const thread = { kind: 'question', root: 'q1', conversationId: 9, messages: [], ...more };
    const dialog = (send?: unknown) => React.createElement(ChangesDialog, { thread, agentId: AGENT, where: 'acme/app', send, onClose: noop });
    draw(inThread ? React.createElement(AgentThread, { thread: { added: {}, ...thread }, agentId: AGENT, rail: dialog }) : dialog(), root);
    await settle();
    return {
      settle,
      asked: () => rows().flatMap((m) => (m.senderId === ME ? m.text : [])),
      text: () => root.all().map((el) => el.data).join(''),
      async answer(kind: 'changeList' | 'patch', value: object, text = '') {
        const to = rows().findLast((m) => m.senderId === ME)!.clientId;
        const at = 50 + rows().length;
        store.set((s: object) => ({ ...s, messages: { 9: [...rows(), { ...message(at, AGENT, `a${at}`, {}), text, [kind]: { to, ...value } }] } }));
        await settle();
      },
      async toggle(n = 0) {
        Object.assign(root.all().filter((el) => el.localName === 'details')[n]!, { open: true }).dispatchEvent(new Event('toggle'));
        await settle();
      },
      async refresh() {
        root.all().find((el) => el.localName === 'button' && el.firstChild?.data === 'Refresh')!.click();
        await settle();
      },
      all: () => root.all(),
      close: () => draw(null, root),
    };
  }
  const noop = () => undefined;
  const list = { branch: 'agent/sums', base: 'origin/main' };

  test('names the branch and the lines, says how many files are missing and that a diff is cut', async () => {
    const page = await open();
    await page.answer('changeList', { ...list, files: [{ path: 'sum.js', added: 2, removed: 1 }, { path: 'logo.png' }], more: 3 });
    assert.match(page.text(), /acme\/app on agent\/sums, compared with origin\/main\. 5 files, \+2 −1 in those listed here\./);
    assert.match(page.text(), /3 more files are missing here: the list is too long to send whole\./);
    await page.toggle();
    await page.answer('patch', { text: '--- a/sum.js\n+++ b/sum.js\n@@ -1 +1 @@\n-old\n+new', cut: true });
    assert.deepEqual(page.asked(), ['Show what this chat changed', 'Show the changes in sum.js']);
    assert.match(page.text(), /This diff is too long to show whole, so it is cut here\./);

    await page.refresh();
    await page.answer('changeList', { ...list, files: [{ path: 'sum.js' }] });
    assert.match(page.text(), /origin\/main\. 1 file\./, 'with no count, no sum');
    assert.doesNotMatch(page.text(), /missing here/);
    await page.toggle();
    await page.answer('patch', { text: '@@ -1 +1 @@\n-old\n+new' });
    assert.doesNotMatch(page.text(), /cut here/);
    page.close();
  });

  test('opens from the pull request window, with an agent that can show changes (R-48)', async () => {
    const sessionDetails = '../client/src/components/SessionDetails.tsx';
    const { SessionDetails } = await import(sessionDetails);
    for (const changes of [AGENT_LEVEL.changes, 0]) {
      const root = new FakeElement('main');
      const press = async (words: string) => {
        root.all().find((el) => el.localName === 'button' && el.firstChild?.data === words)?.click();
        for (let i = 0; i < 20; i++) await new Promise(setImmediate);
      };
      const agent = { id: AGENT, displayName: 'Laptop', protocol: AGENT_LEVEL.answers | AGENT_LEVEL.publishes | changes, online: true, lastSeen: 1 };
      const thread = { kind: 'question', root: 'q1', conversationId: 9, state: 'answered', messages: [{ text: 'Fix it', prompt: { kind: 'prompt', worktree: true } }], about: { branch: 'agent/fix-it' } };
      draw(React.createElement(SessionDetails, { repo: 'acme/app', agent, thread }), root);
      await press('Open a pull request');
      await press('See what changed');
      assert.equal(root.all().some((el) => el.data === 'Asking your agent…'), !!changes);
      draw(null, root);
    }
  });

  test('says why there is nothing to show, with the pull request of the run', async () => {
    const page = await open({ messages: [{ run: { kind: 'done', pull: { repo: 'acme/app', number: 7 } } }] });
    await page.answer('changeList', { branch: '', base: '', files: [] }, 'This run’s worktree is gone.');
    assert.match(page.text(), /This run’s worktree is gone\. See acme\/app#7/);
    page.close();
  });

  test('says that no answer came once it waited, for the list and for a file, and shows one that comes late', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const page = await open();
    const none = /No answer came from your agent\. Press Refresh to ask again\./;
    assert.match(page.text(), /Asking your agent…/);
    assert.doesNotMatch(page.text(), none);
    t.mock.timers.tick(45_000);
    await page.settle();
    assert.match(page.text(), none);
    await page.refresh();
    assert.match(page.text(), /Asking your agent…/, 'a new ask waits again');
    t.mock.timers.tick(45_000);
    await page.answer('changeList', { ...list, files: [{ path: 'sum.js' }] });
    assert.doesNotMatch(page.text(), none);
    await page.toggle();
    assert.match(page.text(), /Loading…/);
    t.mock.timers.tick(45_000);
    await page.settle();
    assert.match(page.text(), none);
    await page.answer('patch', { text: '' }, 'This file shows no difference now.');
    assert.match(page.text(), /This file shows no difference now\./);
    assert.doesNotMatch(page.text(), none);
    page.close();
  });

  describe('comments on its lines (R-30)', () => {
    const patch = { text: '@@ -1,2 +1,2 @@\n-old\n+new\n same' };
    const online = { id: AGENT, displayName: 'Laptop', agentOwner: ME, agentRepos: [], protocol: AGENT_LEVEL.answers | AGENT_LEVEL.changes, online: true, lastSeen: 1 };
    const reviewed = { kind: 'card', request: 5, state: 'waiting', messages: [{ id: 5, text: 'Go', run: { kind: 'request', card: 'K-1', docId: 3 } }, { id: 7, text: 'Two remarks', run: { kind: 'review' } }] };
    const files = (...paths: string[]) => ({ ...list, files: paths.map((path) => ({ path })) });
    const kept = () => JSON.parse((disk.get('draft:comments:q1') as { text: string } | undefined)?.text ?? '[]').map((c: { path: string; line: number; note: string }) => `${c.path}:${c.line} ${c.note}`);
    const sent = () => (store.get().messages[9] ?? []).filter((m: { prompt?: object; run?: object }) => m.prompt || m.run).map(({ text, prompt, run }: { text: string; prompt?: { kind: string; to: string }; run?: { kind: string; request: number; note: string; review?: number } }) => ({ text, ...(prompt && { reply: prompt.to }), ...(run && { fix: run.request, note: run.note, review: run.review }) }));
    async function openWith(thread = {}) {
      const page = await open({ state: 'answered', messages: [{ id: 5, text: 'Go' }], ...thread }, true);
      const button = (words: string) => page.all().find((el) => el.localName === 'button' && el.firstChild?.data === words) as (FakeElement & { disabled?: boolean }) | undefined;
      return {
        ...page,
        button,
        async pick(words: string) {
          page.all().find((el) => el.localName === 'tr' && el.all().some((d) => d.data === words))!.click();
          await page.settle();
        },
        async write(note: string, n = -1) {
          const field = page.all().filter((el) => el.localName === 'textarea').at(n)!;
          Object.assign(field, { value: note }).dispatchEvent(new Event('input'));
          await page.settle();
        },
      };
    }

    beforeEach(() => {
      disk.clear();
      disk.set('identity', { userId: 0 });
      const Watcher = class {
        observe() {}
        disconnect() {}
      };
      Object.assign(globalThis, { getSelection: () => '', Element: FakeElement, HTMLTextAreaElement: Watcher, ResizeObserver: Watcher, MutationObserver: Watcher, CSS: { supports: () => true } });
      store.set((s: { users: object }) => ({ ...s, users: { ...s.users, [AGENT]: online } }));
    });

    for (const [name, thread, whole] of [
      ['a conversation', {}, (text: string) => ({ text, reply: 'q1' })],
      ["a card's run, with the review it waits on", reviewed, (text: string) => ({ text, fix: 5, note: text, review: 7 })],
    ] as const) {
      test(`three in two files reach ${name} as one reply, survive a reload before it and are gone after`, async () => {
        let page = await openWith(thread);
        await page.answer('changeList', files('a.js', 'b.js'));
        await page.toggle(0);
        await page.answer('patch', patch);
        await page.pick('old');
        await page.write('Why?');
        await page.pick('same');
        await page.pick('new');
        await page.write('Name it');
        await page.toggle(1);
        await page.answer('patch', patch);
        assert.deepEqual(kept(), ['a.js:1 Why?', 'a.js:1 Name it'], 'a field left empty goes when the next one opens');
        page.close();

        page = await openWith(thread);
        await page.answer('changeList', files('a.js', 'b.js'));
        assert.match(page.text(), /a\.js2 comments/);
        await page.toggle(1);
        await page.answer('patch', patch);
        await page.pick('same');
        await page.write('Keep it');
        const reply = 'a.js, removed line 1:\n> old\nWhy?\n\na.js, line 1:\n> new\nName it\n\nb.js, line 2:\n> same\nKeep it';
        assert.match(page.text(), new RegExp(`3 comments, ${reply.length} of 4,000 characters`));
        page.button('Send comments')!.click();
        await page.settle();
        assert.deepEqual(sent(), [whole(reply)]);
        assert.equal(disk.has('draft:comments:q1'), false);
        page.close();
      });
    }

    test('one whose line changed or went away says so with the old text, can be removed, and a file that is gone keeps its own', async () => {
      const page = await openWith();
      await page.answer('changeList', files('a.js', 'b.js'));
      await page.toggle(0);
      await page.answer('patch', patch);
      await page.pick('new');
      await page.write('Name it');
      assert.doesNotMatch(page.text(), /changed or is gone/);

      await page.refresh();
      await page.answer('changeList', files('a.js'));
      await page.toggle(0);
      await page.answer('patch', { text: '@@ -1 +1 @@\n-old\n+newer' });
      assert.match(page.text(), /a\.js, line 1: this line changed or is gone\. It was:new/);
      assert.match(page.text(), new RegExp(`1 comment, ${'a.js, line 1 (line has changed since):\n> new\nName it'.length} of`), 'the reply says so too');
      await page.refresh();
      await page.answer('changeList', files('b.js'));
      assert.match(page.text(), /a\.js, line 1: this line changed or is gone\. It was:new/);
      page.button('Remove')!.click();
      await page.settle();
      assert.deepEqual([kept(), page.button('Send comments')], [[], undefined]);
      page.close();
    });

    test('a set that is too long, or a chat that takes no reply, turns the button off and says why', async () => {
      const page = await openWith();
      await page.answer('changeList', files('a.js'));
      await page.toggle(0);
      await page.answer('patch', patch);
      await page.pick('new');
      assert.equal(page.button('Send comments')!.disabled, true, 'an empty field sends nothing');
      await page.write('x'.repeat(4_000));
      assert.match(page.text(), /This is 20 characters too long to send in one message\./);
      assert.equal(page.button('Send comments')!.disabled, true);
      await page.write('x'.repeat(3_980));
      assert.match(page.text(), /4,000 of 4,000 characters/);
      assert.equal(page.button('Send comments')!.disabled, false);
      store.set((s: { users: object }) => ({ ...s, users: { ...s.users, [AGENT]: { ...online, online: false } } }));
      await page.settle();
      assert.match(page.text(), /Your agent is asleep/);
      assert.equal(page.button('Send comments')!.disabled, true);
      page.close();
    });

    test('one that could not be checked says that, and is not called changed', async () => {
      const page = await openWith();
      await page.answer('changeList', files('a.js'));
      await page.toggle(0);
      await page.answer('patch', patch);
      await page.pick('new');
      await page.write('Name it');
      const unread = /a\.js, line 1: this line could not be checked\. It was:new/;

      await page.refresh();
      await page.answer('changeList', { branch: '', base: '', files: [] }, 'Git could not read this folder.');
      assert.match(page.text(), unread);
      assert.doesNotMatch(page.text(), /changed or is gone/);
      await page.refresh();
      await page.answer('changeList', files('a.js'));
      await page.toggle(0);
      await page.answer('patch', { text: '' }, 'Git could not read this folder.');
      assert.match(page.text(), unread);
      assert.doesNotMatch(page.text(), /changed or is gone/);
      page.button('Send comments')!.click();
      await page.settle();
      assert.deepEqual(sent(), [{ text: 'a.js, line 1:\n> new\nName it', reply: 'q1' }]);
      page.close();
    });

    test('one in the part of a diff or a list that was left out says that it may be there', async () => {
      const page = await openWith();
      await page.answer('changeList', files('a.js'));
      await page.toggle(0);
      await page.answer('patch', patch);
      await page.pick('same');
      await page.write('Keep it');
      const left = /a\.js, line 2: this line changed, is gone or is in a part that does not show here\. It was:same/;

      await page.refresh();
      await page.answer('changeList', files('a.js'));
      await page.toggle(0);
      await page.answer('patch', { text: '@@ -1,2 +1,2 @@\n-old\n+new', cut: true });
      assert.match(page.text(), left);
      await page.refresh();
      await page.answer('changeList', { ...files('b.js'), more: 1 });
      assert.match(page.text(), left);
      page.close();
    });

    test('a line that is cut takes none, and the view says why', async () => {
      const page = await openWith();
      await page.answer('changeList', files('a.js'));
      await page.toggle(0);
      await page.answer('patch', { text: `@@ -0,0 +1 @@\n+${'x'.repeat(30_000)}` });
      page.all().findLast((el) => el.localName === 'tr')!.click();
      await page.settle();
      assert.equal(!!page.button('Send comments'), false);
      assert.match(page.text(), /The last line here is cut, so it takes no comment\./);
      page.close();
    });

    test('goes to a run that waits on a review as the message box would send it: without the review after "Not now"', async () => {
      const page = await openWith(reviewed);
      page.button('Not now')!.click();
      await page.answer('changeList', files('a.js'));
      await page.toggle(0);
      await page.answer('patch', patch);
      await page.pick('new');
      await page.write('Name it');
      page.button('Send comments')!.click();
      await page.settle();
      assert.deepEqual(sent().map((m: { review?: number }) => m.review), [undefined]);
      page.close();
    });

    test('a click that ends a selection of text opens no field, and one on the number does', async () => {
      const page = await openWith();
      await page.answer('changeList', files('a.js'));
      await page.toggle(0);
      await page.answer('patch', patch);
      Object.assign(globalThis, { getSelection: () => 'ne' });
      await page.pick('new');
      assert.equal(!!page.button('Remove'), false);
      const number = page.all().find((el) => (el as { 'aria-label'?: string })['aria-label'] === 'Comment on line 1: new')!;
      number.parentNode!.parentNode!.dispatchEvent(Object.defineProperty(new Event('click'), 'target', { value: number }));
      await page.settle();
      assert.ok(page.button('Remove'));
      page.close();
    });

    test('the arrow keys go from line to line and stop at the ends', async () => {
      const page = await openWith();
      await page.answer('changeList', files('a.js'));
      await page.toggle(0);
      await page.answer('patch', patch);
      const body = page.all().find((el) => el.localName === 'tbody')!;
      const lines = page.all().filter((el) => el.localName === 'button' && el.parentNode!.localName === 'td');
      Object.assign(body, { querySelectorAll: () => lines });
      let at = 0;
      lines.forEach((line, i) => Object.assign(line, { focus: () => void (at = i) }));
      const press = (key: string) => {
        const event = Object.defineProperty(Object.assign(new Event('keydown', { cancelable: true }), { key }), 'target', { value: lines[at] });
        body.dispatchEvent(event);
        return [at, event.defaultPrevented];
      };
      assert.deepEqual(['ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'Enter'].map(press), [[0, true], [1, true], [2, true], [2, true], [1, true], [1, false]]);
      page.close();
    });
  });
});

describe('The draft that an agent watches, in client/src/components/AgentThread.tsx (K-420)', () => {
  test('says which of its fixes wait for its owner: all of them on a coding agent that only its owner may start', () => {
    const seat = { protocol: MAX_AGENT_LEVEL - 1, online: true, lastSeen: now };
    const harnesses = [{ name: 'Codex', knobs: ['own', 'bot'] }, { name: 'Antigravity', knobs: ['own', 'attended'] }];
    const setupState = { choice: { claudeMd: false, skills: [], noAttribution: false }, harnesses };
    store.set((s: object) => ({ ...s, messages: { 9: [{ ...message(1, AGENT, 's', {}), setupState }] } }));
    const run = { kind: 'request', card: 'K-7', title: 'Sums', docId: 'd', section: 's', runtime: AGENT, sentAt: now };
    const shown = (harness?: string) => {
      const thread = { kind: 'card', root: 'r', request: 2, conversationId: 9, repo: 'acme/app', harness, messages: [{ ...message(2, ME, 'r', {}), run }], state: 'draft', last: now, added: {}, about: { watch: 'Draft · Checks: 1 failed' } };
      return renderToStaticMarkup(React.createElement(AgentThread, { thread, agentId: AGENT, seat }));
    };
    assert.match(shown('Antigravity'), /I check it every minute\. Failed checks, conflicts and reviews wait for your go\./);
    for (const harness of ['Codex', undefined]) assert.match(shown(harness), /I check it every minute\. I fix failed checks and conflicts myself, three rounds at most\. A review waits for your go\./);
  });
});

describe('A chat forked from the page, in client/src/components/AgentThread.tsx (R-39)', () => {
  test('from a chat that a scheduled task started works as that task does: its own copy, with its model, effort and mode (R-46)', async () => {
    disk.clear();
    disk.set('identity', { userId: 0 });
    watchNothing();
    const seat = { protocol: MAX_AGENT_LEVEL - 1, online: true, lastSeen: now };
    store.set((s: { users: Record<number, object> }) => ({ ...s, users: { [AGENT]: { ...s.users[AGENT], ...seat } } }));
    const said = (id: number, senderId: number, clientId: string, prompt: object) => ({ ...message(id, senderId, clientId, {}), text: 'And the docs', security: 'encrypted', prompt: { to: 'd', ...prompt } });
    const messages = [said(1, AGENT, 'd', { kind: 'due', schedule: 't', at: now }), said(2, AGENT, 'a1', { kind: 'answer' }), said(3, ME, 'r1', { kind: 'reply', sentAt: now, mode: 'plan' }), said(4, AGENT, 'a2', { kind: 'answer' })];
    const task = { id: 't', sentAt: 1, at: '09:00', days: [1], text: 'Check it', repo: 'acme/app', harness: 'Codex', model: 'gpt-5.5', effort: 'high', mode: 'acceptEdits' };
    const thread = { kind: 'question', root: 'd', conversationId: 9, repo: 'acme/app', harness: 'Codex', messages, task, state: 'answered', last: now, added: {} };
    const root = new FakeElement('main');
    const press = async (words: string) => {
      root.all().find((el) => el.localName === 'button' && [el.firstChild?.data, (el as { 'aria-label'?: string })['aria-label']].includes(words))!.click();
      for (let i = 0; i < 20; i++) await new Promise(setImmediate);
    };
    draw(React.createElement(AgentThread, { thread, agentId: AGENT, seat }), root);
    assert.equal(root.all().filter((el) => el.localName === 'button' && el.firstChild?.data === 'Edit').length, 1, 'the words of the task change under Scheduled');
    await press('Edit');
    await press('Send');
    const { prompt } = store.get().messages[9].at(-1);
    draw(null, root);
    const { kind, fork, repo, harness, worktree, model, effort, mode } = prompt;
    assert.deepEqual({ kind, fork, repo, harness, worktree, model, effort, mode }, { kind: 'prompt', fork: { from: 'd', at: 'a1' }, repo: 'acme/app', harness: 'Codex', worktree: true, model: 'gpt-5.5', effort: 'high', mode: 'plan' });
  });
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

  test('a number key answers no question behind an open window (K-428)', async (t) => {
    const open: object[] = [];
    onSystem(t, 'Macintosh', open);
    const root = new FakeElement('main');
    const answered: unknown[] = [];
    draw(React.createElement(QuestionCard, { options: [['once', 'Allow it'], ['deny', 'Deny it']], onAnswer: (value: string) => answered.push(value) }), root);
    t.after(() => draw(null, root));
    await new Promise(setImmediate);
    const picked = () => root.all().filter((el) => String((el as { 'aria-checked'?: unknown })['aria-checked']) === 'true').length;
    const outside = { closest: () => null };

    open.push({});
    await press('1', {}, outside);
    await press('1', {}, { closest: (selector: string) => (selector === 'dialog' ? open[0] : null) });
    assert.equal(picked(), 0);
    open.pop();
    await press('1', {}, outside);
    assert.equal(picked(), 1);
  });
});

describe('Escape in a window with something open on top, in client/src/ui/Dialog.tsx', () => {
  const escape = () => Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

  test('closes only the permissions menu or the model picker, and the window at the next press (K-429)', async (t) => {
    const { document } = globalThis as unknown as { document: EventTarget & { activeElement?: null } };
    const root = new FakeElement('main');
    let closed = 0;
    const picker = { list: [{ name: 'Claude Code', models: ['claude-opus-5-0'] }], value: { harness: 'Claude Code' }, onPick: () => undefined, onEffort: () => undefined };
    const popups = [
      ['setup-menu', React.createElement(SetupButton, { own: true, mode: 'auto', onMode: () => undefined })],
      ['model-picker', React.createElement(ModelButton, picker)],
    ] as const;
    for (const [name, popup] of popups) {
      draw(React.createElement(Dialog, { title: 'New task', onClose: () => closed++ }, popup), root);
      t.after(() => draw(null, root));
      const shown = () => root.all().some((el) => String((el as { class?: string }).class).includes(name));
      root.all().find((el) => el.localName === 'button' && 'aria-expanded' in el)!.click();
      await settle();
      assert.equal(shown(), true, name);
      const dialog = root.all().find((el) => el.localName === 'dialog')!;
      const before = closed;
      const press = async () => {
        const event = escape();
        document.dispatchEvent(event);
        dialog.dispatchEvent(Object.defineProperty(event, 'type', { value: 'keydown' }));
        await settle();
      };
      await press();
      assert.deepEqual([shown(), closed - before], [false, 0], name);
      await press();
      assert.equal(closed - before, 1, name);
      draw(null, root);
    }
  });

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
});

describe('A send that fails from the message box of an agent, in client/src/components/AgentThread.tsx', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  function page(props: object) {
    Object.assign(globalThis, { HTMLTextAreaElement: class {}, ResizeObserver: class { observe() {} disconnect() {} }, CSS: { supports: () => true } });
    const root = new FakeElement('main');
    const element = React.createElement(Box, { name: 'b', placeholder: 'Ask', canSend: true, attach: true, ...props });
    const field = () => root.all().find((el) => el.localName === 'textarea') as FakeElement & { value: string };
    const open = () => draw(element, root);
    open();
    return {
      root,
      open,
      close: () => draw(null, root),
      value: () => field().value,
      async type(value: string) {
        Object.assign(field(), { value }).dispatchEvent(new Event('input'));
        await settle();
      },
      async attach(name: string) {
        const picker = root.all().find((el) => el.localName === 'input')!;
        Object.assign(picker, { files: [new File(['Friday'], name)] }).dispatchEvent(new Event('change'));
        await settle();
      },
      async send() {
        root.all().find((el) => (el as { 'aria-label'?: string })['aria-label'] === 'Send')!.click();
        await settle();
      },
      text: () => root.all().map((el) => el.data).join(' '),
    };
  }

  test('both texts are in the box, the first above, and its file is back (K-430)', async (t) => {
    disk.clear();
    let fail = (_error: Error) => {};
    const box = page({ onSend: () => new Promise((_, reject) => (fail = reject)) });
    t.after(box.close);
    await settle();
    await box.type('first');
    await box.attach('notes.txt');
    await box.send();
    await box.type('second');
    fail(new Error('offline'));
    await settle();
    assert.equal(box.value(), 'first\n\nsecond');
    assert.match(box.text(), /notes\.txt/);
  });

  test('a box that closed while its message sent gets the message back when it opens again (K-430)', async (t) => {
    disk.clear();
    disk.set('identity', { userId: 0 });
    let fail = (_error: Error) => {};
    const box = page({ onSend: () => new Promise((_, reject) => (fail = reject)) });
    t.after(box.close);
    await settle();
    await box.type('first');
    await box.send();
    box.close();
    box.open();
    await settle();
    await box.type('second');
    fail(new Error('offline'));
    await settle();
    assert.equal(box.value(), 'first\n\nsecond');
    box.close();
    box.open();
    await settle();
    assert.equal(box.value(), 'first\n\nsecond', 'and keeps both');
  });

  test('a reply whose file does not upload says so once (K-430)', async (t) => {
    disk.clear();
    t.mock.method(globalThis, 'fetch', () => Promise.reject(new Error('offline')));
    const Watcher = class {
      observe() {}
      disconnect() {}
    };
    Object.assign(globalThis, { getSelection: () => '', Element: FakeElement, HTMLTextAreaElement: Watcher, ResizeObserver: Watcher, MutationObserver: Watcher, CSS: { supports: () => true } });
    store.set((s: object) => ({ ...s, toasts: [], users: { [AGENT]: { id: AGENT, displayName: 'Laptop', agentOwner: ME, agentRepos: [], online: true, lastSeen: 1, protocol: MAX_AGENT_LEVEL - 1 } } }));
    const thread = { kind: 'question', root: 'q1', conversationId: 9, messages: [{ id: 5, conversationId: 9, senderId: ME, clientId: 'q1', createdAt: now, security: 'encrypted', text: 'Go', prompt: { kind: 'prompt', sentAt: now } }], state: 'answered', added: {} };
    const root = new FakeElement('main');
    draw(React.createElement(AgentThread, { thread, agentId: AGENT, seat: { online: true, lastSeen: 1, protocol: MAX_AGENT_LEVEL - 1 } }), root);
    t.after(() => draw(null, root));
    await settle();
    const field = root.all().find((el) => el.localName === 'textarea')!;
    Object.assign(field, { value: 'Read it' }).dispatchEvent(new Event('input'));
    const picker = root.all().find((el) => el.localName === 'input' && (el as { type?: string }).type === 'file')!;
    Object.assign(picker, { files: [new File(['Friday'], 'notes.txt')] }).dispatchEvent(new Event('change'));
    await settle();
    root.all().find((el) => (el as { 'aria-label'?: string })['aria-label'] === 'Send')!.click();
    await settle();
    assert.deepEqual(store.get().toasts.map((toast: { title: string }) => toast.title), ['Message not sent']);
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
    const button = (words: string) => root.all().find((el) => el.localName === 'button' && el.all().some((child) => child.data === words))!;
    return {
      text,
      async click(words: string) {
        button(words).click();
        await settle();
      },
      async type(field: string, value: string) {
        Object.assign(root.all().find((el) => el.localName === field && (el as { type?: string }).type !== 'radio' && (field !== 'input' || (el as { 'aria-label'?: string })['aria-label'] === 'What to change'))!, { value }).dispatchEvent(new Event('input'));
        await settle();
      },
      async name(value: string) {
        Object.assign(root.all().find((el) => el.localName === 'input' && !['radio', 'checkbox', 'search'].includes((el as { type?: string }).type ?? ''))!, { value }).dispatchEvent(new Event('input'));
        await settle();
      },
      async close() {
        root.all().find((el) => (el as { 'aria-label'?: string })['aria-label'] === 'Close')!.click();
        await settle();
      },
    };
  }

  test("the note of Ask for changes on a card asks before the card closes (K-431)", async (t) => {
    t.mock.method(globalThis, 'fetch', () => new Promise(() => {}));
    t.mock.method(api, 'docWords', async () => [{ id: 1, section: 's1', authorId: AGENT, createdAt: 1, updatedAt: 1, envelope: {} }]);
    t.mock.method(api, 'projectRepos', async () => ({ configured: false, repos: [], choices: [] }));
    t.mock.method(keyring, 'openDoc', async () => ({ text: '### R-1: Do the thing\n\nStatus: In review: acme/app#3.\n\nReview: @ann Review required', pos: 1 }));
    store.set((s: object) => ({
      ...s,
      users: { [AGENT]: { id: AGENT, username: 'bo', displayName: 'Bo', agentOwner: null } },
      projects: { 5: { id: 5, name: 'Capstone', ownerId: AGENT, memberIds: [ME, AGENT] } },
      conversations: { 9: { id: 9, type: 'channel', projectId: 5, title: 'general', members: [{ userId: ME }, { userId: AGENT }], unread: 0 } },
      docs: { d: { id: 'd', board: 'roadmap', conversationId: 9, name: 'Roadmap', version: 1, createdAt: 1, updatedAt: 1, updatedBy: AGENT, locks: [] } },
      boardOpen: 5,
      boardCard: 's1',
    }));
    const board = page(React.createElement(BoardView, { project: store.get().projects[5] }), t);
    await settle();
    await board.click('Ask for changes');
    await board.type('input', 'Handle the empty list');
    await board.close();
    assert.match(board.text(), /Discard your note\?/);
    assert.equal(store.get().boardCard, 's1', 'the card stays open');
    await board.click('Discard');
    assert.equal(store.get().boardCard, null);
  });

  test('a card of a run says No answer once the wait is over, without anything else changing (K-434)', async (t) => {
    t.mock.method(globalThis, 'fetch', () => new Promise(() => {}));
    t.mock.method(api, 'docWords', async () => [{ id: 1, section: 's1', authorId: ME, createdAt: 1, updatedAt: 1, envelope: {} }]);
    t.mock.method(api, 'projectRepos', async () => ({ configured: false, repos: [], choices: [] }));
    t.mock.method(keyring, 'openDoc', async () => ({ text: '### R-1: Do the thing\n\nStatus: Ready.', pos: 1 }));
    const before = store.get();
    t.after(() => store.set(() => before));
    const sentAt = Date.now() - RUN_PICKUP_MS + 700;
    const request = { id: 1, conversationId: 8, senderId: ME, clientId: 'r1', createdAt: sentAt, text: '', run: { kind: 'request', card: 'R-1', title: 'Do the thing', docId: 'd', section: 's1', runtime: AGENT, repo: 'acme/app', sentAt } };
    store.set((s: object) => ({
      ...s,
      users: { [AGENT]: { id: AGENT, username: 'bo', displayName: 'Bo', agentOwner: ME, online: true, agentRepos: [{ repo: 'acme/app', harness: 'Claude Code' }] } },
      projects: { 5: { id: 5, name: 'Capstone', ownerId: ME, memberIds: [ME, AGENT] } },
      conversations: {
        8: { id: 8, type: 'direct', members: [{ userId: ME }, { userId: AGENT }], unread: 0 },
        9: { id: 9, type: 'channel', projectId: 5, title: 'general', members: [{ userId: ME }, { userId: AGENT }], unread: 0 },
      },
      messages: { 8: [request] },
      pending: {},
      docs: { d: { id: 'd', board: 'roadmap', conversationId: 9, name: 'Roadmap', version: 2, createdAt: 1, updatedAt: 1, updatedBy: ME, locks: [] } },
      boardOpen: 5,
      boardCard: null,
    }));
    const board = page(React.createElement(BoardView, { project: store.get().projects[5] }), t);
    await settle();
    assert.doesNotMatch(board.text(), /No answer/);
    await new Promise((resolve) => setTimeout(resolve, 900));
    assert.match(board.text(), /No answer/);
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

  const nothing = () => assert.fail('it closed without a yes');
  const thread = { conversationId: 9, root: 1, title: 'Fix the login', messages: [{ id: 1, senderId: ME, createdAt: now, text: 'Fix the login', prompt: { kind: 'prompt', repo: 'acme/app' } }] };
  for (const [name, view] of Object.entries({
    'New team': (onClose: () => void) => React.createElement(NewChatDialog, { initialMode: 'project', onClose }),
    'New channel': (onClose: () => void) => React.createElement(NewChannelDialog, { projectId: 5, onClose }),
    'New doc': (onClose: () => void) => React.createElement(NewDocDialog, { projectId: 5, onClose }),
    'New project': (onClose: () => void) => React.createElement(NewProject, { agents: [], spaces: [], onPick: () => {}, onClose }),
    'Rename doc': (onClose: () => void) => React.createElement(RenameDialog, { doc: { id: 'd', name: 'Plan' }, onClose }),
    'Rename chat': (onClose: () => void) => React.createElement(RenameChat, { thread, onClose }),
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
  }
});

describe('Sessions from your terminal in the Ask your agent form, in client/src/components/AgentsView.tsx', () => {
  test('a change of machine offers the button again (K-432)', async (t) => {
    t.mock.method(globalThis, 'fetch', () => new Promise(() => {}));
    t.mock.method(api, 'projectRepos', async () => ({ configured: false, repos: [], choices: [] }));
    const Watcher = class {
      observe() {}
      disconnect() {}
    };
    Object.assign(globalThis, { HTMLTextAreaElement: Watcher, ResizeObserver: Watcher, MutationObserver: Watcher, Element: FakeElement, CSS: { supports: () => true } });
    const settle = () => new Promise((resolve) => setTimeout(resolve, 30));
    const agent = (id: number) => ({ id, username: `machine${id}`, displayName: `Machine ${id}`, agentOwner: ME, online: true, lastSeen: 1, protocol: MAX_AGENT_LEVEL - 1, agentRepos: [{ repo: 'acme/app', online: true, lastSeen: 1, protocol: MAX_AGENT_LEVEL - 1 }] });
    const chat = (id: number, other: number) => ({ id, type: 'direct', members: [{ userId: ME }, { userId: other }], unread: 0 });
    store.set((s: object) => ({ ...s, agentsOpen: true, agentThread: null, users: { 11: agent(11), 12: agent(12) }, projects: { 5: { id: 5, name: 'Capstone', ownerId: ME, memberIds: [ME, 11, 12] } }, conversations: { 21: chat(21, 11), 22: chat(22, 12) } }));
    const root = new FakeElement('main');
    draw(React.createElement(AgentsView), root);
    t.after(() => draw(null, root));
    await settle();
    const offer = () => root.all().find((el) => el.localName === 'button' && el.firstChild?.data === 'Sessions from your terminal');
    offer()!.click();
    await settle();
    assert.equal(offer(), undefined);
    const machine = root.all().find((el) => el.localName === 'select' && (el as { 'aria-label'?: string })['aria-label'] === 'Machine')!;
    Object.assign(machine, { value: '12' }).dispatchEvent(new Event('input'));
    machine.dispatchEvent(new Event('change'));
    await settle();
    assert.ok(offer(), 'the second machine was not asked yet');
  });
});

describe('The launcher of the desktop app, in client/src/components/Launcher.tsx', () => {
  test('the Enter that ends a composed word opens no row (K-433)', async (t) => {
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
    assert.deepEqual(opened, ['New session']);
  });
});

describe('The card of a run in a chat, in client/src/components/ChatView.tsx', () => {
  test('says No answer once the wait is over, without anything else changing (K-434)', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now });
    const root = new FakeElement('main');
    const settle = async () => {
      for (let i = 0; i < 5; i++) await new Promise(setImmediate);
    };
    draw(React.createElement(RunCard, { run: { kind: 'request', card: 'K-1', title: 'Do it', runtime: AGENT, sentAt: now }, state: null }), root);
    t.after(() => draw(null, root));
    await settle();
    const text = () => root.all().map((el) => el.data).join('');
    assert.match(text(), /Waiting for the agent/);
    t.mock.timers.tick(RUN_PICKUP_MS + 1);
    await settle();
    assert.match(text(), /No answer/);
  });
});

describe('The urgent alert, in client/src/components/Alerts.tsx', () => {
  test('opens as a modal window of its own, so it shows above one that is open, and Escape leaves it (K-435)', async (t) => {
    const modal: string[] = [];
    t.mock.method(FakeElement.prototype, 'showModal', function (this: FakeElement) {
      modal.push(this.localName);
    });
    store.set((s: object) => ({ ...s, urgent: [{ id: 5, conversationId: 9, senderId: AGENT, createdAt: now, text: 'Server is down', security: 'encrypted' }] }));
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
    store.set((s: object) => ({ ...s, activeId: null, conversations: { 9: { id: 9, type: 'channel', projectId: 5, title: 'general', members: [{ userId: ME }, { userId: AGENT }], unread: 0 } }, urgent: [{ id: 5, conversationId: 9, senderId: AGENT, createdAt: now, text: 'Server is down', security: 'encrypted' }] }));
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
});
