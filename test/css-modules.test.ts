import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const modules = fs
  .readdirSync('client/src', { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.module.css'))
  .map((file) => {
    const name = path.join('client/src', file);
    return { name, css: fs.readFileSync(name, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').trim() };
  });

test('CSS Modules name no raw colors', () => {
  assert.ok(modules.length > 0);
  for (const { name, css } of modules) {
    const raw = css.match(/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|lab)\(/gi);
    assert.equal(raw, null, `${name} names ${raw?.join(', ')}; use a variable from styles/base.css`);
  }
});

test('CSS Modules keep their rules in the page layer', () => {
  for (const { name, css } of modules) assert.match(css, /^@layer app \{[\s\S]*\}$/, `${name} must wrap its rules in @layer app`);
});

test('A settle row keeps its height in the scrolling sidebar', () => {
  const css = modules.find((m) => m.name.endsWith('Agents.module.css'))!.css;
  assert.match(css, /\.settleRow \{[^}]*flex-shrink: 0;/, 'a row that clips its swipe may otherwise shrink to nothing on a phone');
});

test('A touch screen shows no field with letters under 16px, so an iPhone never zooms into one (K-520)', () => {
  const base = fs.readFileSync('client/src/styles/base.css', 'utf8');
  assert.match(base, /@media \(pointer: coarse\) \{\s*input,\s*select,\s*textarea \{\s*font-size: max\(16px, var\(--field-size, 1rem\)\) !important;/);
});

test('The link under the sign-in form reads at 4.5:1 on the page, in every theme and accent', () => {
  const auth = modules.find((m) => m.name.endsWith('Auth.module.css'))!.css;
  const link = /\.switch button \{[^}]*?\scolor: var\((--[\w-]+)\)/.exec(auth)![1]!;
  const base = fs.readFileSync('client/src/styles/base.css', 'utf8');
  const luminance = (hex: string) =>
    [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
      const c = parseInt(hex.slice(i * 2, i * 2 + 2), 16) / 255;
      return sum + weight * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    }, 0);
  const valuesOf = (name: string) =>
    [...base.matchAll(new RegExp(`([^{}]+)\\{[^{}]*\\s${name}: #(\\w{6});`, 'g'))].map(([, selector, hex]) => ({ dark: selector!.includes("'dark'"), light: luminance(hex!) }));
  const pages = valuesOf('--bg');
  const links = valuesOf(link);
  assert.deepEqual([pages.length, links.length], [2, 10]);
  for (const { dark, light } of links) {
    const page = pages.find((p) => p.dark === dark)!.light;
    const ratio = (Math.max(light, page) + 0.05) / (Math.min(light, page) + 0.05);
    assert.ok(ratio >= 4.5, `${link} has ${ratio.toFixed(2)}:1`);
  }
});
