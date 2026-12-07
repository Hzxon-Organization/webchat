import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { claudeAbout } from '../agent/claude.ts';

// K-101: the usage chip reads `unifiedWindows` from Claude Code's `rate_limit_event`, which its docs
// leave out. This runs the installed Claude Code for one tiny turn and fails when a release stops
// sending both windows as fractions. It needs `claude` signed in to a claude.ai plan, so it skips
// on a machine without one, such as GitHub's runners.
test('the installed Claude Code still sends both plan windows in its rate limit line (K-101)', { timeout: 90_000 }, async (t) => {
  const status = await promisify(execFile)('claude', ['auth', 'status'], { timeout: 15_000 }).then((r) => r.stdout, () => '');
  if (!/"loggedIn":\s*true/.test(status) || /"authMethod":\s*"(api_key|api_key_helper|third_party)"/.test(status)) return t.skip('no claude.ai plan is signed in to Claude Code');

  const child = spawn('claude', ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--tools', '', '--model', 'haiku'], { stdio: ['pipe', 'pipe', 'inherit'] });
  child.stdin.end(`${JSON.stringify({ type: 'user', message: { role: 'user', content: 'Say ok.' } })}\n`);
  let out = '';
  for await (const chunk of child.stdout) out += chunk;

  const lines = out.split('\n').filter((line) => line.includes('"rate_limit_event"'));
  assert.ok(lines.length, 'Claude Code sent no rate_limit_event line');
  const windows = lines.map((line) => claudeAbout(line)?.limits).filter((l) => l);
  assert.ok(windows.length, `no rate_limit_event holds five_hour and seven_day utilization: ${lines[0]}`);
  for (const limits of windows) {
    assert.ok(limits && 'session' in limits && 'week' in limits, `a rate_limit_event misses a window: ${JSON.stringify(limits)}`);
    // A fraction of 1.0 or less shows as 0 to 100; a release that sends percentages would read 100.
    assert.ok(Object.values(limits).some((n) => n < 100), 'every share reads 100: utilization may have changed scale');
  }
});
