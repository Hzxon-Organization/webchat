import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import './fakeBrowser.ts';

Object.assign(globalThis, { React });
const markdownModule = '../client/src/components/Markdown.tsx';
const { Markdown, PAGE_ROOM } = await import(markdownModule);

const render = (text: string) => renderToStaticMarkup(React.createElement(Markdown, { text }));

describe('Markdown in client/src/components/Markdown.tsx (D-009)', () => {
  test('a line of thousands of > nests only so deep, and the rest shows as text', () => {
    const html = render('>'.repeat(9_999));
    assert.equal(html.match(/<blockquote>/g)?.length, 21);
    assert.ok(html.includes(`<p>${'>'.repeat(9_999 - 21)}</p>`));
    assert.equal(render('> a\n> > b'), '<div class="markdown"><blockquote><p>a</p><blockquote><p>b</p></blockquote></blockquote></div>');
  });

  test('fenced code shows in a box named by its language, with a copy button (D-222)', () => {
    const html = render('```ts title\nconst a = 1 < 2;\n```\n\n```\nplain\n```');
    assert.match(html, /<div class="markdown-code"><div class="markdown-code-bar"><span>ts<\/span><button [^>]*aria-label="Copy code"/);
    assert.ok(html.includes('<pre><code>const a = 1 &lt; 2;</code></pre>'));
    assert.ok(html.includes('<span>Code</span>'), 'a fence with no language');
  });

  test('a block ends only at as many backticks as it began with, and three around words in a line begin none (K-462)', () => {
    const code = (html: string) => [...html.matchAll(/<pre><code>(.*?)<\/code><\/pre>/gs)].map((m) => m[1]);
    const nested = render('````md\n```ts\nconst a = 1;\n```\n````\nafter');
    assert.deepEqual(code(nested), ['```ts\nconst a = 1;\n```']);
    assert.ok(nested.includes('<span>md</span>') && nested.endsWith('<p>after</p></div>'));
    assert.deepEqual(code(render('~~~~\n~~~\n~~~~')), ['~~~']);
    assert.equal(render('```npm test```\nThen push.'), '<div class="markdown"><p><code>npm test</code><br/>Then push.</p></div>');
    assert.ok(render(`${'`'.repeat(60_000)}a\``).length < 61_000);
  });

  test('code in a list keeps its empty lines, and empty lines between items keep one list (K-463)', () => {
    const html = render('1. Run:\n\n   ```sh\n   one\n\n\n   two\n   ```\n\n\n2. Done.');
    assert.ok(html.includes('<pre><code>one\n\n\ntwo</code></pre>'), html);
    assert.equal(html.match(/<ol/g)?.length, 1);
    assert.ok(html.endsWith('<li>Done.</li></ol></div>'));
    assert.equal(render('- a\n\n  b\n\nc'), '<div class="markdown"><ul><li>a<p>b</p></li></ul><p>c</p></div>');
  });

  test('a diff fence shows its rows as a diff, with its changed words marked (R-125)', () => {
    const html = render('```diff\n@@ -3,2 +3,2 @@\n-  return a - b;\n+  return a + b;\n```');
    assert.ok(!html.includes('<pre>'));
    assert.match(html, /<tr class="removed"><td>3<\/td><td>-<\/td><td>  return a <mark>-<\/mark> b;<\/td><\/tr>/);
    assert.match(html, /<tr class="added"><td>3<\/td><td>\+<\/td><td>  return a <mark>\+<\/mark> b;<\/td><\/tr>/);
  });

  test('a heading with a long run of spaces or #s renders at once, without its closing #s', () => {
    const timed = (text: string) => {
      const started = performance.now();
      const html = render(text);
      assert.ok(performance.now() - started < 500, `${text.length} characters took ${performance.now() - started} ms`);
      return html;
    };
    const heading = (text: string) => timed(text).replace(/^<div class="markdown"><h(\d)>(.*)<\/h\1><\/div>$/s, '$1 $2');
    assert.equal(heading(`# a${' '.repeat(2_000)}b`), `1 a${' '.repeat(2_000)}b`);
    for (const run of [' '.repeat(60_000), '#'.repeat(60_000), ' #'.repeat(30_000)]) {
      assert.equal(heading(`# a${run}b`), `1 a${run}b`);
      assert.equal(timed(`para\n# a${run}b`).match(/<h1>/g)?.length, 1);
    }
    assert.equal(heading(`# a${' '.repeat(60_000)}`), '1 a');
    assert.equal(heading(`# a${'#'.repeat(60_000)}`), '1 a');
    assert.equal(heading(`# a${' #'.repeat(30_000)}`), `1 a${' #'.repeat(29_999)}`, 'one closing run comes off');
    assert.equal(heading('## Title ##  '), '2 Title');
    assert.equal(heading('#  Title  #  '), '1 Title');
    assert.equal(heading('# a # b'), '1 a # b');
    assert.equal(heading('# C#'), '1 C');
    assert.equal(heading('# #'), '1 ');
    assert.equal(render('#hashtag'), '<div class="markdown"><p>#hashtag</p></div>');
  });

  test("a change's marks show as ins and del, around a sentence or a code block (R-108)", () => {
    assert.equal(render('A. \u0002B.\u0003 \u0001**C.**\u0003'), '<div class="markdown"><p>A. <del class="markdown-removed">B.</del> <ins><strong>C.</strong></ins></p></div>');
    assert.ok(render('A.\n\u0001\n```\nx\n```\n\u0003').startsWith('<div class="markdown"><p>A.</p><ins><div class="markdown-code">'));
  });

  test('a paragraph of only bold words is marked as a heading, as an agent writes one (D-222)', () => {
    assert.equal(render('**Still to do:**\n- Deploy.'), '<div class="markdown"><p class="markdown-heading"><strong>Still to do:</strong></p><ul><li>Deploy.</li></ul></div>');
    assert.equal(render('**Next**:'), '<div class="markdown"><p class="markdown-heading"><strong>Next</strong>:</p></div>');
    assert.equal(render('**Coordinator:** runs it.'), '<div class="markdown"><p><strong>Coordinator:</strong> runs it.</p></div>');
    assert.equal(render('**A** and **B**'), '<div class="markdown"><p><strong>A</strong> and <strong>B</strong></p></div>');
  });

  test("a link shows its address after its label only when asked, as a run's brief does (D-105)", () => {
    const link = '<a href="https://x.test/a" target="_blank" rel="noopener noreferrer">the spec</a>';
    assert.equal(render('See [the spec](https://x.test/a).'), `<div class="markdown"><p>See ${link}.</p></div>`);
    const html = renderToStaticMarkup(React.createElement(Markdown, { text: 'See [the spec](https://x.test/a).', urls: true }));
    assert.equal(html, `<div class="markdown"><p>See ${link} (https://x.test/a).</p></div>`);
  });
});

describe('crafted Markdown in client/src/components/Markdown.tsx (K-136)', () => {
  const GITHUB_COMMENT = 65_536;
  const quick = (text: string, name = `${text.length} characters`) => {
    // Other work on the machine stretches the time on the clock, not the processor time of this thread.
    const started = process.threadCpuUsage();
    const html = render(text);
    const took = process.threadCpuUsage(started).user / 1000;
    assert.ok(took < 200, `${name} took ${Math.round(took)} ms`);
    return html;
  };

  test('a line that is almost a table rule renders at once, and a rule needs a cell for each of the header', () => {
    assert.equal(quick(`a|b\n${' '.repeat(1_500)}-${' '.repeat(1_500)}x`), '<div class="markdown"><p>a|b</p><ul><li>x</li></ul></div>');
    assert.equal(render('a | b\n---\nc'), '<div class="markdown"><p>a | b</p><hr/><p>c</p></div>');
  });

  test('a text draws only so many table cells, and the rows past them show as text', () => {
    quick(`${'|'.repeat(1_500)}\n-|-\n${'|\n'.repeat(1_500)}`, "the entry's table");
    const html = quick(`${'a|'.repeat(1_500)}\n${'-|'.repeat(1_500)}\n${'|\n'.repeat(1_500)}`, 'a table of 1,500 by 1,500');
    assert.equal(html.match(/<th>/g)?.length, 1_500);
    assert.equal(html.match(/<td>/g)?.length, 9_000);
    assert.ok(html.endsWith(`</table></div><p>${'|<br/>'.repeat(1_493)}|</p></div>`));
    const tables = quick(`a|b\n-|-\n${'1|2\n'.repeat(100)}\n`.repeat(60), '60 tables');
    assert.equal(tables.match(/<td>/g)?.length, 10_000, 'the cells of every table in the text count');
  });

  test('a table still renders as a table, with a short row padded to its header', () => {
    const table = '<div class="markdown-table"><table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td><strong>2</strong></td></tr><tr><td>3</td><td></td></tr></tbody></table></div>';
    assert.equal(render('| a | b |\n|:--|--:|\n| 1 | **2** |\n| 3 |\nafter'), `<div class="markdown">${table}<p>after</p></div>`);
    assert.equal(render('a | b\n--- | ---\n1 | **2**\n3 |'), `<div class="markdown">${table}</div>`);
  });

  test('a list item of spaces before a line separator renders at once', () => {
    const run = ' '.repeat(GITHUB_COMMENT);
    assert.equal(quick(`- ${run}x\u2028y`, 'a list item'), '<div class="markdown"><ul><li>x\u2028y</li></ul></div>');
    assert.match(quick(`- [ ] ${run}x\u2028y`, 'a task'), /^<div class="markdown"><ul><li class="task"><input [^>]*\/> x\u2028y<\/li><\/ul><\/div>$/);
  });

  test('marks that nothing closes render at once, as typed, and so does a span past 500 characters', () => {
    let ticks = '';
    for (let n = 1; ticks.length < GITHUB_COMMENT; n++) ticks += `${'`'.repeat(n)}a`;
    for (const marks of [...['[', '`', '[a](', '*a ', '~~a '].map((mark) => mark.repeat(GITHUB_COMMENT / mark.length)), ticks]) {
      assert.equal(quick(`x ${marks}`, `${marks.length} characters of ${marks.slice(0, 4)}`), `<div class="markdown"><p>x ${marks}</p></div>`);
    }
    const long = 'a'.repeat(600);
    assert.equal(render(`x **${long}** *${long}* ~~${long}~~ \`${long}\``), `<div class="markdown"><p>x **${long}** *${long}* ~~${long}~~ \`${long}\`</p></div>`);
    assert.equal(render(`x **${'a'.repeat(500)}**`), `<div class="markdown"><p>x <strong>${'a'.repeat(500)}</strong></p></div>`);
    const address = `https://x.test/${long}`;
    const link = (url: string, label: string) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    assert.equal(render(`[d](${address})`), `<div class="markdown"><p>[d](${link(address, address)})</p></div>`, 'a long address still opens');
    assert.equal(render('[a [b](https://x.test)'), `<div class="markdown"><p>[a ${link('https://x.test', 'b')}</p></div>`, "a link's label starts at its last [");
  });

  test('code, a link, bold, italic and struck text still show', () => {
    assert.equal(
      render('`a` ``b`c`` [d](https://x.test) **e *f* g** ~~h~~'),
      '<div class="markdown"><p><code>a</code> <code>b`c</code> <a href="https://x.test" target="_blank" rel="noopener noreferrer">d</a> <strong>e <em>f</em> g</strong> <del>h</del></p></div>',
    );
  });
});

describe('code highlighting and math in Markdown (R-42)', () => {
  test('lazy loaders are not loaded by plain Markdown without code or math', async () => {
    const highlightMod = '../client/src/highlight.ts';
    const mathMod = '../client/src/math.ts';
    const { isHighlightLoaded, loadHighlight, MAX_CODE_LENGTH } = await import(highlightMod);
    const { isMathLoaded, loadMath, MAX_MATH_LENGTH } = await import(mathMod);
    const diffTableMod = '../client/src/ui/DiffTable.tsx';
    const { DiffTable } = await import(diffTableMod);
    const { codeRows } = await import('../client/src/diff.ts');

    assert.equal(isHighlightLoaded(), false, 'highlight.js has not loaded yet');
    assert.equal(isMathLoaded(), false, 'KaTeX has not loaded yet');

    await Promise.all([loadHighlight(), loadMath()]);
    assert.equal(isHighlightLoaded(), true);
    assert.equal(isMathLoaded(), true);

    // Code block with known language gets highlighted synchronously
    const tsHtml = render('```ts\nconst n = 42;\n```');
    assert.match(tsHtml, /<span class="hljs-keyword">const<\/span>/);
    assert.match(tsHtml, /<span class="hljs-number">42<\/span>/);

    // Streaming: growing code block stays highlighted synchronously on every chunk
    const chunk1 = render('```ts\nconst a = 1;');
    const chunk2 = render('```ts\nconst a = 1;\nconst b = 2;');
    assert.match(chunk1, /hljs-keyword/);
    assert.match(chunk2, /hljs-keyword/);

    // Code block with no language or unknown language stays plain
    const noLang = render('```\nconst n = 42;\n```');
    assert.ok(!noLang.includes('hljs-'));
    const unknownLang = render('```nonexistentlang\nconst n = 42;\n```');
    assert.ok(!unknownLang.includes('hljs-'));

    // Code block over MAX_CODE_LENGTH stays plain
    const bigCode = 'const x = 1;\n'.repeat(Math.ceil((MAX_CODE_LENGTH + 50) / 13));
    const bigHtml = render('```ts\n' + bigCode + '\n```');
    assert.ok(!bigHtml.includes('hljs-'));

    // Diff fence with file ending highlights code and keeps word marks
    const diffHtml = render('```diff\n--- a/sum.ts\n+++ b/sum.ts\n@@ -1,1 +1,1 @@\n-const x = a - 1;\n+const x = a + 2;\n```');
    assert.match(diffHtml, /hljs-keyword/);
    assert.match(diffHtml, /<mark>-<\/mark>/);
    assert.match(diffHtml, /<mark>\+<\/mark>/);

    // DiffTable with file prop (as used in SessionSteps) highlights Python
    const pyDiff = renderToStaticMarkup(
      React.createElement(DiffTable, {
        rows: codeRows('@@ -1,1 +1,1 @@\n-def add(a, b):\n+def mul(a, b):'),
        file: 'src/calc.py',
      }),
    );
    assert.match(pyDiff, /hljs-keyword/);
    assert.match(pyDiff, /<mark>/);

    // Diff with unknown file ending stays plain
    const plainDiff = render('```diff\n--- a/notes.xyz\n+++ b/notes.xyz\n@@ -1,1 +1,1 @@\n-const x = 1;\n+const x = 2;\n```');
    assert.ok(!plainDiff.includes('hljs-'));

    // Inline and block math render as MathML
    const inlineMath = render('Euler: $$e^{i\\pi} + 1 = 0$$ holds.');
    assert.match(inlineMath, /<span class="math-inline"><span class="katex"><math xmlns="http:\/\/www\.w3\.org\/1998\/Math\/MathML">/);
    assert.ok(inlineMath.includes('<msup>'));

    const blockMath = render('$$\n\\frac{a}{b}\n$$');
    assert.match(blockMath, /<div class="math-block"><span class="katex"><math xmlns="http:\/\/www\.w3\.org\/1998\/Math\/MathML" display="block">/);
    assert.ok(blockMath.includes('<mfrac>'));

    const singleLineBlock = render('$$x^2 + 1$$');
    assert.match(singleLineBlock, /<div class="math-block">/);
    assert.ok(singleLineBlock.includes('display="block"'));

    // Single $ and \(...\) stay plain; code spans with $$ stay code
    const prices = render('Costs $5 and $10, or \\(x^2\\), and `$$y^2$$`.');
    assert.ok(!prices.includes('<math'));
    assert.ok(prices.includes('$5 and $10'));
    assert.ok(prices.includes('<code>$$y^2$$</code>'));

    // Invalid formula falls back to as-typed
    const broken = render('Bad: $$\\frac{1}{$$ here.');
    assert.ok(!broken.includes('<math'));
    assert.ok(broken.includes('$$\\frac{1}{$$'));

    const brokenBlock = render('$$\n\\unknowncommand{x}\n$$');
    assert.ok(!brokenBlock.includes('<math'));
    assert.ok(brokenBlock.includes('\\unknowncommand{x}'));

    // Run's brief (urls: true) keeps math as typed so hidden comments/phantoms stay visible (D-105)
    const briefInline = renderToStaticMarkup(React.createElement(Markdown, { text: 'Note $$x % secret$$', urls: true }));
    assert.ok(!briefInline.includes('<math'));
    assert.ok(briefInline.includes('$$x % secret$$'));

    const briefBlock = renderToStaticMarkup(React.createElement(Markdown, { text: '$$\n\\phantom{hidden} + 1\n$$', urls: true }));
    assert.ok(!briefBlock.includes('<math'));
    assert.ok(briefBlock.includes('\\phantom{hidden} + 1'));

    // XSS: scripts inside code blocks or formulas never become raw HTML tags
    const xssCode = render('```html\n<script>alert(1)</script>\n```');
    assert.ok(!xssCode.includes('<script>'));
    assert.ok(xssCode.includes('&lt;'));

    const xssMath = render('$$\\text{<script>alert(1)</script>}$$');
    assert.ok(!xssMath.includes('<script>'));
    assert.ok(xssMath.includes('&lt;script&gt;'));

    const untrustedHref = render('$$\\href{javascript:alert(1)}{click}$$');
    assert.ok(!untrustedHref.includes('href='));
    assert.ok(!untrustedHref.includes('<a '));

    // Math over MAX_MATH_LENGTH stays plain
    const bigMath = '$$x' + '+1'.repeat(MAX_MATH_LENGTH) + '$$';
    const bigMathHtml = render(bigMath);
    assert.ok(!bigMathHtml.includes('<math'));
    assert.ok(bigMathHtml.includes('$$x+1'));

    // Crafted unclosed $$ stays linear time (D-278)
    const started = performance.now();
    const unclosed = render('$$\n'.repeat(10_000));
    assert.ok(performance.now() - started < 500, 'unclosed $$ rendered in linear time');
    assert.ok(!unclosed.includes('<math'));
  });
});

describe('a page of many texts in client/src/components/Markdown.tsx (K-180)', () => {
  const fill = (part: string, max = 9_990) => part.repeat(Math.floor(max / part.length));
  const page = (texts: string[], Text = Markdown) => {
    const room = { left: PAGE_ROOM };
    return texts.map((text) => renderToStaticMarkup(React.createElement(Text, { text, room, url: 'https://x.test/1' })));
  };
  before(async () => {
    const [highlight, math] = ['../client/src/highlight.ts', '../client/src/math.ts'];
    await Promise.all([(await import(highlight)).loadHighlight(), (await import(math)).loadMath()]);
  });

  test('100 crafted sections draw little more than one page has room for, and the last show as typed', () => {
    const fence = (lang: string, code: string) => fill(`\`\`\`${lang}\n${code}\n\`\`\`\n`);
    const crafted = {
      cells: `${'a|'.repeat(1_000)}\n${'-|'.repeat(1_000)}\n${'|\n'.repeat(10)}`,
      spans: fill('*a* '),
      'marks that nothing closes': fill('*a '),
      lines: fill('a\n'),
      quotes: fill(`${'>'.repeat(20)}a\n\n`),
      formulas: fill(`$$\\begin{matrix}${'&'.repeat(1_900)}\\end{matrix}$$\n\n`),
      'formulas that fail': fill(`$$${'\\hphantom{'.repeat(180)}${'}'.repeat(180)}$$\n\n`),
      code: fence('json', '1,'.repeat(1_600)),
      'code with no colors': fence('ruby', '; '.repeat(1_600)),
      changes: fence('diff', `--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-${'1 '.repeat(500)}\n+${'2 '.repeat(500)}`),
    };
    for (const [name, text] of Object.entries(crafted)) {
      const html = page(Array.from({ length: 100 }, () => text));
      const elements = html.join('').match(/<[a-z]/g)!.length;
      assert.ok(elements < 30_000, `100 sections of ${name} drew ${elements} elements`);
      assert.equal(html.at(-1)!.replace(/&gt;/g, '>').replace(/&amp;/g, '&'), `<div class="markdown"><pre class="markdown-typed">${text}</pre></div>`, `the last section of ${name}`);
    }
  });

  test('100 sections as people write them draw as they do alone', async () => {
    const texts = Array.from({ length: 100 }, (_, n) =>
      `## Step ${n}\n\nWe **agreed** on [this](https://x.test/${n}).\n\n- one\n- [x] two\n\n| a | b |\n|---|---|\n| 1 | ${n} |\n\n\`\`\`ts\nconst n = ${n};\n\`\`\`\n\nIt costs $$n^2$$.\n${'Plain words. '.repeat(100)}`,
    );
    await wait();
    const alone = texts.map(render);
    await wait();
    assert.deepEqual(page(texts), alone);
  });

  test("a pull request's text past 10,000 characters is cut, with a link to the rest", async () => {
    const pullDetails = '../client/src/components/PullDetails.tsx';
    const { PullText } = await import(pullDetails);
    const [whole, cut] = page(['a'.repeat(10_000), 'a'.repeat(10_001)], PullText);
    assert.equal(whole, render('a'.repeat(10_000)));
    assert.equal(cut, `${whole}<p class="muted">The rest is on <a href="https://x.test/1" target="_blank" rel="noopener noreferrer">GitHub</a>.</p>`);
  });
});
