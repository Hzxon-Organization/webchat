import assert from 'node:assert/strict';
import { beforeEach, test, type TestContext } from 'node:test';
import * as React from 'react';
import { AGENT_LEVEL, type HarnessSpend, type HarnessState, type SetupState, type UsageDTO } from '../shared/types.ts';
import { FakeElement } from './fakeBrowser.ts';
import './fakeDisk.ts';

Object.assign(globalThis, { React });
const [clientStore, agentSetup, usagePane, clientUsage, clientAgents, preactModule, preact] = ['../client/src/store.ts', '../client/src/components/AgentSetup.tsx', '../client/src/components/UsagePane.tsx', '../client/src/usage.ts', '../client/src/agents.ts', '../client/src/preact.ts', 'preact'];
const { store } = await import(clientStore);
const { AgentSetup } = await import(agentSetup);
const { UsagePane } = await import(usagePane);
const { costOf, hitRate, money, resetWords, tokens, workedWords } = await import(clientUsage);
const { UPDATE } = await import(clientAgents);
await import(preactModule);
const { render: draw } = await import(preact);

const [ME, AGENT, CHAT] = [1, 2, 9];
const [SECOND, MINUTE, HOUR, DAY] = [1000, 60_000, 3_600_000, 86_400_000];
const now = new Date(2026, 11, 28, 12).getTime();
const seconds = (ms: number) => ms / 1000;

const claude: HarnessState = { name: 'Claude Code', linked: true, path: '/bin/claude', knobs: ['claudeMd', 'noAttribution', 'limits'] };
const codex: HarnessState = { name: 'Codex', linked: true, path: '/bin/codex', knobs: ['limits'] };
const hermes: HarnessState = { name: 'Hermes', linked: true, path: '/bin/hermes', knobs: ['own'] };
const nothing: UsageDTO = { plans: [], spent: { today: [], week: [], month: [] } };
const counts = { input: 340, output: 12_300, cacheRead: 4_100_000, cacheWrite: 90_000 };
const plan = (left: number, used = 40, at = now - 5 * MINUTE): UsageDTO => ({ ...nothing, plans: [{ harness: 'Claude Code', at, limits: { session: used }, ends: { session: seconds(now + left) } }] });
const today = (...spent: HarnessSpend[]): UsageDTO => ({ ...nothing, spent: { ...nothing.spent, today: spent } });

const clock = (t: TestContext) => t.mock.timers.enable({ apis: ['Date', 'setInterval'], now });
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise(setImmediate);
};

function mount(t: TestContext, element: React.ReactElement) {
  const root = new FakeElement('main');
  draw(element, root);
  t.after(() => draw(null, root));
  const read = (el: FakeElement): string => el.childNodes.map((child) => (child.localName === '#text' ? child.data : ` ${read(child)} `)).join('');
  const words = (el: FakeElement) => read(el).replace(/\s+/g, ' ').trim();
  const all = (name: string) => root.all().filter((el) => el.localName === name) as Array<FakeElement & { role?: string; value?: string; checked?: boolean; 'aria-label'?: string }>;
  return {
    text: () => words(root),
    bars: () => all('div').flatMap((el) => (el.role === 'img' ? [el['aria-label']] : [])),
    rows: () => all('tr').map((row) => row.childNodes.map(words)),
    buttons: () => all('button').map(words),
    toggle: (label: string) => all('label').find((el) => words(el) === label)!.all().find((el) => el.localName === 'input') as FakeElement & { checked?: boolean },
    async press(button: string) {
      all('button').find((el) => words(el) === button)!.click();
      await settle();
    },
    async pick(value: string) {
      all('input').find((el) => el.value === value)!.dispatchEvent(new Event('change'));
      await settle();
    },
  };
}

const pane = (t: TestContext, usage: UsageDTO | undefined, harnesses = [claude]) => mount(t, React.createElement(UsagePane, { usage, harnesses, machine: 'Laptop' }));

test('a plan shows how much of each window is used, when it resets and when the harness said so (R-55)', (t) => {
  clock(t);
  const usage: UsageDTO = { ...nothing, plans: [{ harness: 'Claude Code', at: now - 5 * MINUTE, limits: { session: 40, week: 85, fable: 7 }, ends: { session: seconds(now + 130 * MINUTE), week: seconds(now + 3 * DAY + 4 * HOUR) } }] };
  const page = pane(t, usage);
  assert.match(page.text(), /Claude Code As of 11:55( AM)? Session 40% Resets in 2 h 10 min Weekly 85% Resets in 3 d 4 h Weekly · Fable 7% Usage/);
  assert.deepEqual(page.bars(), ['Session: 40% used, resets in 2 h 10 min', 'Weekly: 85% used, resets in 3 d 4 h', 'Weekly · Fable: 7% used']);
  assert.match(pane(t, plan(HOUR, 40, now - 2 * DAY)).text(), /As of .*26.*12:00/, 'with the date when it was not today');
});

test('a window that has reset never shows the old percent, also when it resets while the page is open', async (t) => {
  clock(t);
  assert.deepEqual(pane(t, plan(-MINUTE, 93)).bars(), ['Session: has reset since']);
  const page = pane(t, plan(20 * SECOND, 93));
  await settle();
  assert.match(page.text(), /Session 93% Resets in 1 min/);
  t.mock.timers.tick(30 * SECOND);
  await settle();
  assert.match(page.text(), /Session Has reset since/);
  assert.doesNotMatch(page.text(), /93/);
});

test('a harness with no limits says why, and one that is not linked shows none', (t) => {
  const text = pane(t, nothing, [claude, codex, hermes, { ...hermes, name: 'Antigravity', linked: false }]).text();
  assert.match(text, /Claude Code No limits reported yet\. Claude Code reports them as it answers, when it signs in with a plan\. Codex No limits reported yet\. Codex has none when it signs in with an API key\. Hermes Not reported by harness Usage/);
  assert.doesNotMatch(text, /Antigravity/);
  assert.match(pane(t, nothing, [{ ...claude, linked: false }]).text(), /No coding agent is linked on Laptop\./);
});

test('an agent from before usage is asked to update, and shows nothing else', (t) => {
  assert.equal(pane(t, undefined).text(), UPDATE);
});

test('each harness shows its turns, time and cost, and each model its tokens, with what it does not report named and never 0', (t) => {
  const page = pane(
    t,
    today(
      { harness: 'Claude Code', turns: 12, ms: 80 * MINUTE, models: [{ model: 'claude-opus-5-5', tokens: counts, usd: 1.25 }, { model: '', tokens: { ...counts, input: 0, cacheRead: 0, cacheWrite: 0 }, usd: 0.004 }] },
      { harness: 'Codex', turns: 1, ms: 20 * SECOND, models: [{ model: 'gpt-6', tokens: counts }, { model: 'gpt-6-mini', tokens: counts, usd: 2 }] },
      { harness: 'Hermes', turns: 2, ms: MINUTE, models: [{ model: 'gemini-4' }] },
      { harness: 'Antigravity', turns: 1, ms: MINUTE, models: [{ model: '' }] },
    ),
  );
  const head = ['Model', 'Input', 'Output', 'Cache read', 'Cache write', 'Cache hit rate', 'Cost'];
  const numbers = ['340', '12k', '4.1m', '90k', '98%'];
  assert.deepEqual(page.rows(), [
    head,
    ['Opus 5.5', ...numbers, '$1.25'],
    ['Other models', '0', '12k', '0', '0', '', '<$0.01'],
    head,
    ['gpt-6', ...numbers, 'Not reported'],
    ['gpt-6-mini', ...numbers, '$2.00'],
    head,
    ['gemini-4', 'Not reported', 'Not reported'],
    head,
    ['Model not reported', 'Not reported', 'Not reported'],
  ]);
  assert.match(page.text(), /Claude Code 12 turns · worked 1 h 20 min · \$1\.25 Model/);
  assert.match(page.text(), /Codex 1 turn · worked 20 s · \$2\.00 for some of its models Model/);
  assert.match(page.text(), /Hermes 2 turns · worked 1 min Model/, 'no cost is no $0.00');
  assert.match(page.text(), /only turns that ran through WebChat on Laptop, by the days of that machine’s clock, and is kept there for 90 days\. .* not a bill\./);
});

test('the person picks the days it counts, and days with no turns say so', async (t) => {
  const page = pane(t, { ...nothing, spent: { ...nothing.spent, month: [{ harness: 'Hermes', turns: 1_200, ms: 30 * HOUR, models: [] }] } });
  assert.match(page.text(), /No turns ran through WebChat today\./);
  await page.pick('week');
  assert.match(page.text(), /No turns ran through WebChat in the last 7 days\./);
  await page.pick('month');
  assert.match(page.text(), /Hermes 1,200 turns · worked 30 h Not reported by harness/);
  assert.doesNotMatch(page.text(), /No turns/);
});

test('times, tokens, shares and money read as words', () => {
  assert.deepEqual([1, 10 * MINUTE, 2 * HOUR, DAY - 1, 3 * DAY + 4.5 * HOUR, 0].map((left) => resetWords(now + left, now)), ['Resets in 1 min', 'Resets in 10 min', 'Resets in 2 h', 'Resets in 1 d', 'Resets in 3 d 4 h', 'Has reset since']);
  assert.deepEqual([0, 45 * SECOND, 61 * MINUTE, 26 * HOUR].map(workedWords), ['1 s', '45 s', '1 h 1 min', '26 h']);
  assert.deepEqual([0, 999, 1_600, 2_000_000, 4_100_000_000].map(tokens), ['0', '999', '2k', '2m', '4.1b']);
  assert.deepEqual([0, 0.001, 0.01, 1234.5].map(money), ['$0.00', '<$0.01', '$0.01', '$1,234.50']);
  assert.deepEqual([costOf([]), costOf([{ model: 'a' }]), costOf([{ model: 'a', usd: 1 }, { model: 'b', usd: 0.5 }])], [undefined, undefined, '$1.50']);
  assert.deepEqual([hitRate({ input: 10, output: 5, cacheRead: 80, cacheWrite: 10 }), hitRate({ input: 10, output: 5, cacheRead: 0, cacheWrite: 0 }), hitRate({ input: 0, output: 5, cacheRead: 0, cacheWrite: 0 })], ['80%', '0%', undefined]);
});

beforeEach(() => {
  const agent = { id: AGENT, username: 'laptop', displayName: 'Laptop', agentOwner: ME, agentRepos: [], online: true, lastSeen: 1, protocol: AGENT_LEVEL.answers | AGENT_LEVEL.setup };
  store.set((s: object) => ({
    ...s,
    me: { id: ME, username: 'ann', displayName: 'Ann', agentOwner: null },
    users: { [AGENT]: agent },
    conversations: { [CHAT]: { id: CHAT, type: 'direct', members: [{ userId: ME }, { userId: AGENT }], unread: 0, muted: false } },
    messages: {},
    pending: {},
  }));
});

async function dialog(t: TestContext, usage: boolean) {
  const page = mount(t, React.createElement(AgentSetup, { usage, onClose: () => undefined }));
  await settle();
  const rows = () => store.get().messages[CHAT] as Array<{ senderId: number; clientId: string }>;
  const waited = page.text();
  const setupState: SetupState = { to: rows().findLast((m) => m.senderId === ME)!.clientId, claudeMd: true, skills: [], choice: { claudeMd: false, skills: [], noAttribution: false, linked: ['Claude Code'] }, harnesses: [claude, hermes], usage: plan(HOUR) };
  store.set((s: object) => ({ ...s, messages: { [CHAT]: [...rows(), { id: 50, conversationId: CHAT, senderId: AGENT, clientId: 'a50', createdAt: now, kind: 'sync', security: 'encrypted', text: '', setupState }] } }));
  await settle();
  return { ...page, waited };
}

test('Agent settings open on the first harness, or on Usage when asked for it, and a change not applied yet survives a look at Usage', async (t) => {
  clock(t);
  const asked = await dialog(t, true);
  assert.match(asked.waited, /Asking your agent for your usage…/);
  assert.match(asked.text(), /Plan limits Claude Code/);
  assert.ok(!asked.buttons().includes('Apply'));

  const page = await dialog(t, false);
  assert.match(page.waited, /Asking your agent what it can load…/);
  assert.doesNotMatch(page.text(), /Plan limits/);
  const attribution = () => page.toggle('No AI attribution');
  assert.ok(!attribution().checked);
  Object.assign(attribution(), { checked: true }).dispatchEvent(new Event('change'));
  await settle();
  await page.press('Usage');
  assert.match(page.text(), /Plan limits Claude Code/);
  assert.ok(!page.buttons().includes('Apply'));
  await page.press('Claude Code');
  assert.ok(attribution().checked);
  assert.ok(page.buttons().includes('Apply'));
});
