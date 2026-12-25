import assert from 'node:assert/strict';
import fs from 'node:fs';
import { before, describe, test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import './fakeBrowser.ts';

Object.assign(globalThis, { React });
const preact = 'preact';
const client = '../client/src';
const { render: draw } = await import(preact);
const { LANGUAGES, highlightCodeSync, loadHighlight } = await import(`${client}/highlight.ts`);
const { loadMath, renderMathSync } = await import(`${client}/math.ts`);
const { chatText } = await import(`${client}/components/format.tsx`);
const { Markdown } = await import(`${client}/components/Markdown.tsx`);
const { DiffTable } = await import(`${client}/ui/DiffTable.tsx`);
const { useFollow } = await import(`${client}/ui/JumpToNewest.tsx`);
await import(`${client}/preact.ts`);

class FakeElement {
  childNodes: FakeElement[] = [];
  scrollTop = 0;
  parentNode: FakeElement | null = null;
  innerHTML = '';
  data = '';
  style = {};
  constructor(readonly localName: string) {}
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get nextSibling(): FakeElement | null {
    return this.parentNode?.childNodes[this.parentNode.childNodes.indexOf(this) + 1] ?? null;
  }
  insertBefore(child: FakeElement, next: FakeElement | null) {
    child.remove();
    this.childNodes.splice(next ? this.childNodes.indexOf(next) : this.childNodes.length, 0, child);
    child.parentNode = this;
  }
  removeChild(child: FakeElement) {
    this.childNodes.splice(this.childNodes.indexOf(child), 1);
    child.parentNode = null;
  }
  remove() {
    this.parentNode?.removeChild(this);
  }
  setAttribute(name: string, value: string) {
    Object.assign(this, { [name]: value });
  }
  removeAttribute() {}
  addEventListener() {}
  removeEventListener() {}
  get scrollHeight() {
    return this.all().filter((el) => el.innerHTML).length;
  }
  all(): FakeElement[] {
    return this.childNodes.flatMap((child) => [child, ...child.all()]);
  }
}
Object.assign((globalThis as unknown as { document: object }).document, {
  createElementNS: (_: string, name: string) => new FakeElement(name),
  createTextNode: (data: string) => Object.assign(new FakeElement('#text'), { data }),
});

const fill = (part: string, length: number) => part.repeat(Math.ceil(length / part.length)).slice(0, length);

// Processor time, since other work on the laptop stretches the time on the clock.
function quick(name: string, work: () => unknown) {
  const started = process.cpuUsage();
  work();
  const took = process.cpuUsage(started).user / 1000;
  assert.ok(took < 500, `${name} took ${Math.round(took)} ms`);
}

describe('how long one block takes to draw (K-239)', () => {
  before(() => Promise.all([loadHighlight(), loadMath()]));

  for (const lang of new Set(Object.values<string>(LANGUAGES))) {
    test(`10,000 characters of ${lang} color quickly, whatever they are`, () => {
      for (const part of ['a', '$', '"', ' ', 'ab ', `${'a'.repeat(600)};`, `${'$'.repeat(600)};`, 'A=', '0* ', '<a\n<', '\\A0', '豈i']) {
        quick(`${lang} of ${part.slice(0, 5)}`, () => highlightCodeSync(fill(part, 10_000), lang));
      }
      quick(`${lang} of empty lines`, () => highlightCodeSync(`${'<<a;'.repeat(400)}${'\n'.repeat(2_400)}`, lang));
    });
  }

  test('a formula that defines commands or uses the inner ones of KaTeX shows as typed, and one with built-in commands draws', () => {
    const own = `\\def\\a{${'&'.repeat(1_600)}}\\begin{matrix}${'\\a'.repeat(90)}\\end{matrix}`;
    quick('a formula', () => assert.equal(renderMathSync(own, true), null));
    for (const define of ['\\def\\a{x}', '\\gdef\\a{x}', '\\edef\\a{x}', '\\xdef\\a{x}', '\\newcommand{\\a}{x}', '\\renewcommand{\\a}{x}', '\\providecommand{\\a}{x}']) {
      assert.equal(renderMathSync(`${define}\\a`, true), null, define);
    }
    assert.equal(renderMathSync('a \\tag{x} \\df@tag', true), null);
    assert.match(renderMathSync('a \\neq b \\implies \\dfrac{a}{b} \\neq 1, \\dots', true)!, /<mfrac>/);
  });

  test('Ruby keeps the colors of a heredoc', () => {
    assert.match(highlightCodeSync('sql = <<~SQL\n  select 1\n\n  SQL\nputs sql\n', 'ruby')!, /hljs-string">&lt;&lt;~SQL\n  select 1\n\n  SQL</);
  });

  test('code as people write it keeps its colors', () => {
    const code = fs.readFileSync('client/src/highlight.ts', 'utf8');
    assert.match(highlightCodeSync(code, 'ts')!, /hljs-keyword/);
    assert.match(highlightCodeSync(`${code}\nconst sha512 = '${'0f'.repeat(64)}';\n// ${'='.repeat(200)}\n`, 'ts')!, /hljs-keyword/);
  });
});

describe('how much one task draws (K-239)', () => {
  before(() => Promise.all([loadHighlight(), loadMath()]));

  const long = `const a = 1;\n${'a'.repeat(2_400)}`;
  const patch = `@@ -1 +1 @@\n${long.replace(/^/gm, '+')}`;
  const formula = `\\begin{matrix}${'&'.repeat(1_900)}\\end{matrix}`;
  const pages: Record<string, () => React.ReactNode[]> = {
    'code in a chat': () => chatText(`\`\`\`ts\n${long}\n\`\`\`\n`),
    'code in Markdown': () => [React.createElement(Markdown, { text: `\`\`\`ts\n${long}\n\`\`\`` })],
    'changes in Markdown': () => [React.createElement(Markdown, { text: `\`\`\`diff\n--- a/a.ts\n+++ b/a.ts\n${patch}\n\`\`\`` })],
    "a session's edits": () => [React.createElement(DiffTable, { rows: [{ kind: 'same', text: 'const a = 1;', line: 1 }, { kind: 'same', text: 'a'.repeat(2_400), line: 2 }], file: 'a.ts' })],
    'formulas in a chat': () => chatText(`$$${formula}$$`),
  };
  for (const [name, block] of Object.entries(pages)) {
    test(`20 blocks of ${name} draw over several tasks, and all of them draw`, async () => {
      const root = new FakeElement('main');
      const drawn = () => root.all().filter((el) => el.innerHTML.includes('hljs-keyword') || el.innerHTML.includes('<math') || (el as { class?: string }).class === 'hljs-keyword').length;
      await wait();
      draw(Array.from({ length: 20 }, (_, key) => React.createElement('div', { key }, ...block())), root);
      assert.ok(drawn() >= 1 && drawn() <= 3, `the first task drew ${drawn()}`);
      for (let n = 0; n < 200 && drawn() < 20; n++) await wait();
      assert.equal(drawn(), 20);
      draw(null, root);
    });
  }

  test('a chat stays at its newest message while its formulas draw', async () => {
    const root = new FakeElement('main');
    const Chat = () => {
      const list = React.useRef(null);
      useFollow(list, 1);
      return React.createElement('div', { ref: list }, ...Array.from({ length: 20 }, () => chatText(`$$${formula}$$`)).flat());
    };
    await wait();
    draw(React.createElement(Chat), root);
    const list = root.firstChild!;
    for (let n = 0; n < 200 && list.scrollHeight < 20; n++) await wait();
    assert.equal(list.scrollHeight, 20);
    assert.equal(list.scrollTop, 20);
    draw(null, root);
  });

  test('one message draws only so many formulas, also when they wait, and the rest show as typed', async () => {
    for (const first of ['', `\`\`\`ts\n${long}\n\`\`\``]) {
      const root = new FakeElement('main');
      await wait();
      draw(React.createElement('p', null, ...chatText(first), ...chatText(`$$${formula}$$ `.repeat(10))), root);
      for (let n = 0; n < 50; n++) await wait();
      assert.equal(root.all().filter((el) => el.innerHTML.includes('<math')).length, 1);
      draw(null, root);
    }
  });

  test('a short chat of code and formulas draws whole in one task', async () => {
    await wait();
    const html = renderToStaticMarkup(React.createElement('p', null, ...Array.from({ length: 20 }, () => chatText('So:\n```ts\nconst n = 42;\n```\ncosts $$n^2$$')).flat()));
    assert.equal(html.match(/hljs-keyword/g)?.length, 20);
    assert.equal(html.match(/<math /g)?.length, 20);
  });
});
