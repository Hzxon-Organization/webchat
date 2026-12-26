import assert from 'node:assert/strict';
import fs from 'node:fs';
import { before, describe, test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { encryptFile } from '../shared/e2ee.ts';
import './fakeBrowser.ts';

Object.assign(globalThis, { React });
const preact = 'preact';
const client = '../client/src';
const { render: draw } = await import(preact);
const { LANGUAGES, highlightCodeSync, languageFromFile, loadHighlight, resolveLanguage } = await import(`${client}/highlight.ts`);
const { loadMath, renderMathSync } = await import(`${client}/math.ts`);
const { chatText } = await import(`${client}/components/format.tsx`);
const { Markdown } = await import(`${client}/components/Markdown.tsx`);
const { DiffTable } = await import(`${client}/ui/DiffTable.tsx`);
const { useFollow } = await import(`${client}/ui/JumpToNewest.tsx`);
const { SessionSteps } = await import(`${client}/components/SessionSteps.tsx`);
const { FileBubble } = await import(`${client}/components/ChatView.tsx`);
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
      quick(`${lang} of empty lines`, () => highlightCodeSync(`${'<<a;'.repeat(400)}${'\n'.repeat(1_900)}`, lang));
      quick(`${lang} of a long word`, () => highlightCodeSync(`@media ${fill('-a', 9_990)}`, lang));
    });
  }

  test('code with other languages in it colors quickly, however deep or often they stand there', () => {
    const inside: [string, string, string, string][] = [
      ['yaml', '<%', '"#{', '%><%a%>'],
      ['dockerfile', 'RUN ', '"$(', '\nRUN a;'],
      ['html', '<script>', '`${', '</script><script>a</script>'],
      ['js', '=<a ><script>', '`${', '</script><script>a</script>'],
      ['js', '', '=<script >', '/>'],
      ['ts', '', '=<script >', '/>'],
    ];
    for (const [lang, before, open, pieces] of inside) {
      quick(`${lang} in ${open}`, () => highlightCodeSync(`${before}${fill(open, 4_900)}${fill(pieces, 4_900)}`, lang));
    }
  });

  test('a page of many scripts and styles keeps its colors', () => {
    const page = '<script>if (a < b) go(`<b>${a}</b>`);</script>\n<style>.a { color: red }</style>\n<script>08a</script>\n'.repeat(60);
    const html = highlightCodeSync(page, 'html')!;
    assert.equal(html.match(/hljs-keyword/g)?.length, 60);
    assert.equal(html.match(/hljs-attribute/g)?.length, 60);
  });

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

  const long = `const a = 1;\n${'a'.repeat(1_900)}`;
  const patch = `@@ -1 +1 @@\n${long.replace(/^/gm, '+')}`;
  const formula = `\\begin{matrix}${'&'.repeat(600)}\\end{matrix}`;
  const pages: Record<string, () => React.ReactNode[]> = {
    'code in a chat': () => chatText(`\`\`\`ts\n${long}\n\`\`\`\n`),
    'code in Markdown': () => [React.createElement(Markdown, { text: `\`\`\`ts\n${long}\n\`\`\`` })],
    'changes in Markdown': () => [React.createElement(Markdown, { text: `\`\`\`diff\n--- a/a.ts\n+++ b/a.ts\n${patch}\n\`\`\`` })],
    "a session's edits": () => [React.createElement(DiffTable, { rows: [{ kind: 'same', text: 'const a = 1;', line: 1 }, { kind: 'same', text: 'a'.repeat(1_900), line: 2 }], file: 'a.ts' })],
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

  test('a message of the longest formulas that people write draws whole', async () => {
    const matrix = `\\begin{bmatrix}${Array(10).fill(Array(10).fill('0').join(' & ')).join(' \\\\ ')}\\end{bmatrix}`;
    const root = new FakeElement('main');
    draw(React.createElement('p', null, ...chatText(`$$${matrix}$$ `.repeat(7))), root);
    for (let n = 0; n < 50; n++) await wait();
    assert.equal(root.all().filter((el) => el.innerHTML.includes('<math')).length, 7);
    draw(null, root);
  });

  test('a task counts the elements that its blocks draw, and a message never draws more than its room', async () => {
    const block = `\`\`\`yaml\n<%${'"#{'.repeat(55)}%>${'<%a%>'.repeat(20)}\n\`\`\`\n`;
    for (const [messages, inFirst, inAll] of [[Array(20).fill(block), 5, 20], [[block.repeat(12)], 1, 1]] as const) {
      const root = new FakeElement('main');
      const drawn = () => root.all().filter((el) => el.innerHTML.includes('hljs-')).length;
      await wait();
      draw(messages.map((text, key) => React.createElement('p', { key }, ...chatText(text))), root);
      assert.ok(drawn() <= inFirst, `the first task drew ${drawn()}`);
      for (let n = 0; n < 50; n++) await wait();
      assert.equal(drawn(), inAll);
      draw(null, root);
    }
  });

  test('a task meets only a few languages for the first time', async () => {
    const root = new FakeElement('main');
    const drawn = () => root.all().filter((el) => el.innerHTML).length;
    const languages = [...new Set(Object.values<string>(LANGUAGES))];
    await wait();
    draw(React.createElement('p', null, ...languages.flatMap((lang) => chatText(`\`\`\`${lang}\na\n\`\`\``))), root);
    assert.ok(drawn() <= 8, `the first task drew ${drawn()}`);
    for (let n = 0; n < 50; n++) await wait();
    assert.equal(drawn(), languages.length);
    draw(null, root);
  });

  test('a short chat of code and formulas draws whole in one task', async () => {
    await wait();
    const html = renderToStaticMarkup(React.createElement('p', null, ...Array.from({ length: 20 }, () => chatText('So:\n```ts\nconst n = 42;\n```\ncosts $$n^2$$')).flat()));
    assert.equal(html.match(/hljs-keyword/g)?.length, 20);
    assert.equal(html.match(/<math /g)?.length, 20);
  });
});

describe('which code gets colors (K-269)', () => {
  before(() => loadHighlight());

  const patch = (ending: string) => `--- a/a.${ending}\n+++ b/a.${ending}\n@@ -1 +1 @@\n+let a = 1;`;
  const places: Record<string, (name: string) => React.ReactNode[]> = {
    'code in a chat': (name) => chatText(`\`\`\`${name}\nlet a = 1;\n\`\`\``),
    'code in Markdown': (name) => [React.createElement(Markdown, { text: `\`\`\`${name}\nlet a = 1;\n\`\`\`` })],
    'changes in Markdown': (name) => [React.createElement(Markdown, { text: `\`\`\`diff\n${patch(name)}\n\`\`\`` })],
    "a session's edits": (name) => [React.createElement(SessionSteps, { events: [{ kind: 'edit', title: `a.${name}`, detail: patch(name), at: 1 }] })],
  };
  for (const [place, block] of Object.entries(places)) {
    const html = async (name: string) => {
      await wait();
      return renderToStaticMarkup(React.createElement('div', null, ...block(name)));
    };

    test(`${place} shows plain when nobody knows its language`, async () => {
      for (const name of ['nobody-knows', ...Object.getOwnPropertyNames(Object.prototype)].flatMap((n) => [n, n.toUpperCase()])) {
        const shown = await html(name);
        assert.match(shown, /let a = 1;/, name);
        assert.doesNotMatch(shown, /hljs-/, name);
      }
    });

    test(`${place} keeps its colors, in capitals too`, async () => {
      for (const name of ['ts', 'TS']) assert.match(await html(name), /hljs-keyword[^>]*>let</, name);
    });
  }

  test('every language and file ending in the list is known, in capitals too, and no name is no language', () => {
    for (const [name, language] of Object.entries<string>(LANGUAGES)) {
      for (const typed of [name, name.toUpperCase()]) {
        assert.equal(resolveLanguage(typed), language, typed);
        assert.equal(languageFromFile(`src/A.${typed}`), language, typed);
      }
    }
    assert.equal(resolveLanguage(''), null);
    assert.equal(languageFromFile('src/README'), null);
  });
});

test('a photo on screen is checked again when its message changes (D-354)', async (t) => {
  const sealed = async (text: string) => {
    const { data, ...signed } = await encryptFile(new Uint8Array([0xff, 0xd8, 0xff, ...Buffer.from(text)]));
    return { data, file: { id: 'f'.repeat(22), ...signed, name: 'board.jpg', type: 'image/jpeg', size: data.length } };
  };
  const [first, second] = [await sealed('one'), await sealed('two')];
  t.mock.method(globalThis, 'fetch', async (address: string) => (address.startsWith('/api/') ? Response.json({ url: 'https://files.test/f' }) : new Response(first.data)));
  const page = new FakeElement('div');
  const shows = async (file: object) => {
    draw(React.createElement(FileBubble, { file, sentAt: Date.now() }), page);
    await wait(100);
    return page.all().flatMap((el) => (el.localName === 'img' ? ['a photo'] : el.data || []));
  };
  assert.deepEqual(await shows(first.file), ['a photo']);
  assert.deepEqual(await shows(second.file), ['The file could not be opened. Try again.']);
});
