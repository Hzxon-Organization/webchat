import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { describe, test } from 'node:test';
import { chatSpans, firstEmoji } from '../client/src/chatText.ts';

describe('Chat text styles in client/src/chatText.ts', () => {
  test('bold, italic and code spans split out of plain text', () => {
    assert.deepEqual(chatSpans('a **b** *c* `d` e'), [
      { style: 'plain', text: 'a ' },
      { style: 'bold', text: 'b' },
      { style: 'plain', text: ' ' },
      { style: 'italic', text: 'c' },
      { style: 'plain', text: ' ' },
      { style: 'code', text: 'd' },
      { style: 'plain', text: ' e' },
    ]);
  });

  test('a fenced block keeps its language name and keeps its stars as typed', () => {
    assert.deepEqual(chatSpans('see\n```ts\nconst a = **b**;\n```\nok'), [
      { style: 'plain', text: 'see\n' },
      { style: 'block', text: 'const a = **b**;', lang: 'ts' },
      { style: 'plain', text: 'ok' },
    ]);
  });

  test('math between $$ splits out on one line or several, while single $ and \\(...\\) stay plain', () => {
    assert.deepEqual(chatSpans('sum $$x^2 + 1$$ ok'), [
      { style: 'plain', text: 'sum ' },
      { style: 'math', text: 'x^2 + 1', raw: '$$x^2 + 1$$' },
      { style: 'plain', text: ' ok' },
    ]);
    assert.deepEqual(chatSpans('see\n$$\n\\frac{a}{b}\n$$'), [
      { style: 'plain', text: 'see\n' },
      { style: 'math', text: '\\frac{a}{b}', raw: '$$\n\\frac{a}{b}\n$$', display: true },
    ]);
    for (const text of ['costs $5 and $10', '\\(x^2\\)', '$$not closed', '$$   $$']) {
      assert.deepEqual(chatSpans(text), [{ style: 'plain', text }]);
    }
  });

  test('stars inside words or alone stay plain, as do headings, links and HTML', () => {
    for (const text of ['2*3*4', 'a*b* c', 'x**y** z', 'a * b * c', '# Heading', '[x](https://example.com)', '<b>hi</b>', '**not closed']) {
      assert.deepEqual(chatSpans(text), [{ style: 'plain', text }]);
    }
  });

  // Processor time, since other work on the machine stretches the time on the clock.
  test('styles 32K characters of stars or dollars about as fast in one text as in 32', () => {
    const cost = (texts: string[]) => {
      const started = process.cpuUsage();
      for (const text of texts) chatSpans(text);
      const { user, system } = process.cpuUsage(started);
      return user + system;
    };
    const textsOf = (length: number) => ['**a'.repeat(length / 3), ' **a'.repeat(length / 4), `${'x**a'.repeat(length / 4)}a** `, '$'.repeat(length), `$$a${'x'.repeat(length)}`];
    const short = textsOf(1_000);
    for (const [i, text] of textsOf(32_000).entries()) {
      assert.deepEqual(chatSpans(text), [{ style: 'plain', text }]);
      const times = Math.min(...Array.from({ length: 5 }, () => cost([text]) / cost(Array(32).fill(short[i]))));
      assert.ok(times < 4, `${text.slice(0, 4)}… took ${times.toFixed(1)} times as long in one text as in 32`);
    }
  });

  // Safari before 16.4 has no lookbehind. The build cannot rewrite a regex, so one in the page's
  // code, or in shared/, which the page and the service worker bundle, throws when its module loads
  // on iOS 15, and the page stays white (D-052).
  test('no client regex uses lookbehind', async () => {
    for (const dir of [new URL('../client/src/', import.meta.url), new URL('../shared/', import.meta.url)]) {
      for (const file of await readdir(dir, { recursive: true })) {
        if (!/\.tsx?$/.test(file)) continue;
        assert.doesNotMatch(await readFile(new URL(file, dir), 'utf8'), /\(\?<[=!]/, file);
      }
    }
  });
});

describe('The first emoji typed into the reaction tray', () => {
  test('keeps a whole sequence: skin tone, family, flag', () => {
    assert.equal(firstEmoji('👍🏽'), '👍🏽');
    assert.equal(firstEmoji('ab👨‍👩‍👧x🎉'), '👨‍👩‍👧');
    assert.equal(firstEmoji('🇳🇱'), '🇳🇱');
  });

  test('is null for text with no emoji', () => {
    assert.equal(firstEmoji('hello'), null);
    assert.equal(firstEmoji(''), null);
  });
});

describe('chatText rendering with code highlighting and math (R-42)', () => {
  test('highlights code blocks, renders MathML, falls back on invalid math, and escapes scripts', async () => {
    const React = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    await import('./fakeBrowser.ts');
    Object.assign(globalThis, { React });
    const formatMod = '../client/src/components/format.tsx';
    const highlightMod = '../client/src/highlight.ts';
    const mathMod = '../client/src/math.ts';
    const { chatText } = await import(formatMod);
    const { loadHighlight } = await import(highlightMod);
    const { loadMath } = await import(mathMod);
    await Promise.all([loadHighlight(), loadMath()]);

    const render = (text: string) => renderToStaticMarkup(React.createElement('span', null, chatText(text)));

    const code = render('```ts\nconst a = 1;\n```');
    assert.match(code, /class="chat-code-block"/);
    assert.match(code, /hljs-keyword/);

    const plainCode = render('```\nconst a = 1;\n```');
    assert.ok(!plainCode.includes('hljs-'));

    const math = render('value $$x^2$$');
    assert.match(math, /<span class="math-inline"><span class="katex"><math/);

    const blockMath = render('$$\n\\frac{1}{2}\n$$');
    assert.match(blockMath, /<span class="math-block"><span class="katex"><math[^>]*display="block"/);

    const broken = render('bad $$\\frac{1}{$$');
    assert.ok(!broken.includes('<math'));
    assert.ok(broken.includes('$$\\frac{1}{$$'));

    const xss = render('```html\n<script>alert(1)</script>\n```\n$$\\text{<script>alert(2)</script>}$$');
    assert.ok(!xss.includes('<script>'));
  });
});
