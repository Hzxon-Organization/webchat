import assert from 'node:assert/strict';
import os from 'node:os';
import { afterEach, test } from 'node:test';
import { acpHarness } from '../agent/acp.ts';
import { ACP_AGENTS } from '../agent/acp-agents.ts';
import { claudeArgs, claudeHarness, talkCheck } from '../agent/claude.ts';
import { codexHarness } from '../agent/codex.ts';
import { SANDBOX, turnSetup } from '../agent/harness.ts';

const dir = os.tmpdir();
const harnesses = () => [claudeHarness('', dir), codexHarness('', dir), ...ACP_AGENTS.map((agent) => acpHarness({ agent, program: '', self: [], dataDir: dir }))];

afterEach(() => (SANDBOX.on = false));

test('with the sandbox off, a card run and a question of each harness run in the owner\'s own setup, a card run in Auto', () => {
  assert.deepEqual(harnesses().map((h) => h.name), ['Claude Code', 'Codex', 'Hermes', 'Antigravity']);
  for (const h of harnesses()) {
    const { knobs } = h.offers();
    assert.deepEqual(turnSetup(knobs), { own: true, mode: 'auto' }, `${h.name}: a card run`);
    assert.deepEqual(turnSetup(knobs, { own: false }), { own: true, mode: 'auto' }, `${h.name}: a question with no mode`);
    assert.deepEqual(turnSetup(knobs, { own: false, mode: 'plan' }), { own: true, mode: 'plan' }, `${h.name}: a question keeps the mode its owner picked`);
    assert.deepEqual(knobs.filter((k) => ['claudeMd', 'skills', 'noAttribution'].includes(k)), [], h.name);
  }
  assert.deepEqual(turnSetup([]), { own: false }, 'an adapter without the knob never runs own setup');
});

test('with the sandbox on, turns run as before D-165: a card run restricted, a question only as its owner turned on', () => {
  SANDBOX.on = true;
  for (const h of harnesses()) {
    const { knobs } = h.offers();
    assert.deepEqual(turnSetup(knobs), { own: false }, `${h.name}: a card run`);
    assert.deepEqual(turnSetup(knobs, { own: false, mode: 'plan' }), { own: false }, `${h.name}: a question its owner did not turn on`);
    assert.deepEqual(turnSetup(knobs, { own: true }), { own: true, mode: undefined }, `${h.name}: a question with no mode keeps the harness's`);
  }
  assert.deepEqual(claudeHarness('', dir).offers().knobs, ['claudeMd', 'skills', 'noAttribution', 'own', 'talk', 'bot', 'sessions', 'limits']);
});

test('only an own-setup Claude Code turn turns on Claude in Chrome (D-174)', () => {
  const args = (more: object) => claudeArgs({ settings: '/s.json', session: 's', resume: false, schema: {}, ...more });
  assert.ok(args({ own: true }).includes('--chrome'), 'own setup');
  assert.ok(!args({}).includes('--chrome'), 'a restricted run keeps the lab browser (D-122)');
  assert.ok(!args({ own: true, talk: true }).includes('--chrome'), 'a talk-only turn has no tool');
});

test('a Claude Code turn that can ask its owner may send them an image with no question, and one that cannot has no such tool (R-129)', () => {
  const args = (more: object) => claudeArgs({ settings: '/s.json', session: 's', resume: false, schema: {}, own: true, ...more });
  const asking = args({ mcp: '/c/mcp.json', mode: 'auto' });
  assert.equal(asking[asking.indexOf('--allowedTools') + 1], 'mcp__webchat__send_image');
  assert.ok(!args({}).includes('--allowedTools'));
});

test('a project\'s other folders reach an own-setup Claude Code turn, one --add-dir each, and only the ACP agents with a flag for them (R-088, D-193)', () => {
  const args = claudeArgs({ settings: '/s.json', session: 's', resume: false, schema: {}, own: true, also: ['/a', '/b'] });
  assert.deepEqual(args.flatMap((arg, i) => (arg === '--add-dir' ? [args[i + 1]] : [])), ['/a', '/b']);
  assert.deepEqual(ACP_AGENTS.filter((a) => a.addDir).map((a) => a.name), ['Antigravity'], 'Hermes drops additionalDirectories, so it refuses a project of several folders');
});

test('in an own-setup Claude Code turn a cd holds only for the command it is in, so the card of a later one names that folder again (K-407, D-392)', () => {
  const env = { CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR: '1' };
  for (const [context, settings] of [[undefined, { env }], [{ files: '/c/files' }, { env, permissions: { additionalDirectories: ['/c/files'] } }]] as const) {
    const own = claudeArgs({ settings: '/s.json', session: 's', resume: false, schema: {}, own: true, context });
    assert.deepEqual(own.flatMap((arg, i) => (arg === '--settings' ? [JSON.parse(own[i + 1]!)] : [])), [settings], 'one --settings, since Claude Code reads only the last');
  }
});

test("the team's context reaches an own-setup Claude Code turn: its files to read and its ticked skills as the plugin team (R-091)", () => {
  const context = { files: '/c/files', team: '/c/team' };
  const own = claudeArgs({ settings: '/s.json', session: 's', resume: false, schema: {}, own: true, context });
  assert.deepEqual(own.flatMap((arg, i) => (arg === '--add-dir' || arg === '--plugin-dir' ? [arg, own[i + 1]] : [])), ['--plugin-dir', '/c/team', '--add-dir', '/c/team'], 'nobody approved the files, and --add-dir would load a .claude folder in them');
  assert.deepEqual(JSON.parse(own[own.indexOf('--settings') + 1]!).permissions, { additionalDirectories: ['/c/files'] });
  const talk = claudeArgs({ settings: '/s.json', session: 's', resume: false, schema: {}, own: true, talk: true, context });
  assert.ok(!talk.includes('/c/team') && !talk.includes('/c/files'), "a teammate's talk-only turn loads none of it");
});

test('every harness offers bots, each behind the wall, but Antigravity, whose maker lets it run only with its owner there (R-133, K-420)', () => {
  const offering = (knob: string) => harnesses().filter((h) => h.offers().knobs.includes(knob)).map((h) => h.name);
  assert.deepEqual([offering('bot'), offering('attended')], [['Claude Code', 'Codex', 'Hermes'], ['Antigravity']]);
});

test('only Claude Code offers a talk-only turn, with no tool and none of the owner\'s setup, and refuses one whose init line shows more (R-079, D-169)', () => {
  assert.deepEqual(harnesses().filter((h) => h.offers().knobs.includes('talk')).map((h) => h.name), ['Claude Code'], 'Codex and the ACP agents cannot prove a turn with no tool');
  const args = claudeArgs({ settings: '/s.json', session: 's', resume: false, schema: {}, talk: true, own: true, mcp: '/m.json', skills: '/k', claudeMd: '/c.md', mode: 'auto' });
  assert.equal(args[args.indexOf('--tools') + 1], '', 'no tool');
  for (const flag of ['--restricted', '--safe-mode', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence']) assert.ok(args.includes(flag), flag);
  for (const flag of ['--settings', '--mcp-config', '--plugin-dir', '--add-dir', '--append-system-prompt-file', '--permission-mode', '--permission-prompt-tool', '--resume']) assert.ok(!args.includes(flag), `not ${flag}`);
  const init = (more: object) => JSON.stringify({ type: 'system', subtype: 'init', tools: ['StructuredOutput'], mcp_servers: [], skills: [], slash_commands: [], plugins: [{ name: 'own', path: 'builtin' }], ...more });
  assert.equal(talkCheck(init({})), true);
  assert.match(String(talkCheck(init({ tools: ['StructuredOutput', 'Bash'] }))), /Bash/);
  assert.match(String(talkCheck(init({ mcp_servers: [{ name: 'github' }] }))), /github/);
  assert.match(String(talkCheck(init({ plugins: [{ name: 'theirs', path: '/Users/x/.claude/plugins/theirs' }] }))), /theirs/);
  assert.match(String(talkCheck(init({ tools: undefined }))), /did not say/);
  assert.equal(talkCheck('{"type":"result"}'), undefined);
});
