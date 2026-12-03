import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

/** Each CSS Module under client/src, without its comments. */
const modules = fs
  .readdirSync('client/src', { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.module.css'))
  .map((file) => {
    const name = path.join('client/src', file);
    return { name, css: fs.readFileSync(name, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').trim() };
  });

// A module's colors come from D-083's variables, so a theme or dark mode changes them in one place (D-181).
test('CSS Modules name no raw colors', () => {
  assert.ok(modules.length > 0);
  for (const { name, css } of modules) {
    const raw = css.match(/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|lab)\(/gi);
    assert.equal(raw, null, `${name} names ${raw?.join(', ')}; use a variable from styles/base.css`);
  }
});

// Global styles sit in the `app` layer (layers.css); a module outside it would beat every one of them.
test('CSS Modules keep their rules in the page layer', () => {
  for (const { name, css } of modules) assert.match(css, /^@layer app \{[\s\S]*\}$/, `${name} must wrap its rules in @layer app`);
});
