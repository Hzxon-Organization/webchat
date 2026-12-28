import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, test } from 'node:test';

type Color = [number, number, number];
const css = fs.readFileSync('client/src/styles/base.css', 'utf8');
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector!, colors: new Map([...body!.matchAll(/(--[\w-]+): (#[0-9a-f]{6});/g)].map(([, name, hex]) => [name!, hex!])) }));
const themes = (['light', 'dark'] as const).map((theme) => {
  const own = rules.filter(({ selector }) => (theme === 'dark') === selector.includes("[data-theme='dark']"));
  return { theme, colors: own.find((r) => r.colors.has('--bg'))!.colors, sent: own.flatMap((r) => r.colors.get('--bubble-out') ?? []), over: theme === 'light' ? ([38, 37, 30, 0.05] as const) : ([255, 255, 255, 0.06] as const) };
});

const rgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Color;
const light = (color: Color) => {
  const [r, g, b] = color.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as Color;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Color, b: Color) => {
  const [dark, bright] = [light(a), light(b)].sort((x, y) => x - y) as [number, number];
  return (bright + 0.05) / (dark + 0.05);
};

describe('text stands out from what is behind it by 4.5 to 1 (WCAG AA)', () => {
  for (const { theme, colors, sent, over } of themes) {
    const quoted = (behind: Color) => behind.map((v, i) => over[i]! * over[3] + v * (1 - over[3])) as Color;
    const fits = (text: string, behind: Color, where: string) => {
      const ratio = contrast(rgb(colors.get(text)!), behind);
      assert.ok(ratio >= 4.5, `${text} on ${where} in the ${theme} theme is ${ratio.toFixed(2)}`);
    };

    test(`names of senders in a bubble and in a quote, ${theme}`, () => {
      const names = [...colors.keys()].filter((name) => name.startsWith('--name-'));
      assert.equal(names.length, 9);
      assert.equal(sent.length, 5, 'one for each accent');
      for (const behind of [colors.get('--bubble-in')!, ...sent].map(rgb)) for (const name of names) for (const color of [behind, quoted(behind)]) fits(name, color, 'a bubble');
    });

    test(`grey and colored text on a selected row, and initials on their tint, ${theme}`, () => {
      for (const text of ['muted-0', 'ok', 'warn', 'danger']) fits(`--${text}`, rgb(colors.get('--sidebar-hover')!), 'a selected row');
      for (const tone of ['ok', 'warn', 'danger']) fits(`--${tone}`, rgb(colors.get(`--${tone}-soft`)!), 'its tint');
    });
  }
});
