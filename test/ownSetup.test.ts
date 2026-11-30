// Which setup a turn runs in, for each harness WebChat ships (D-157, D-165). agentServe.ts runs a
// card and a question through Claude Code and Codex end to end; acp.test.ts runs the ACP own path.
import assert from 'node:assert/strict';
import os from 'node:os';
import { afterEach, test } from 'node:test';
import { acpHarness } from '../agent/acp.ts';
import { ACP_AGENTS } from '../agent/acp-agents.ts';
import { claudeHarness } from '../agent/claude.ts';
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
    // Own setup ignores the owner's picks of CLAUDE.md, skills and attribution, so no adapter offers them (D-115).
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
  assert.deepEqual(claudeHarness('', dir).offers().knobs, ['claudeMd', 'skills', 'noAttribution', 'noPlan', 'own']);
});
