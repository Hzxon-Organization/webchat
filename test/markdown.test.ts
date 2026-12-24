import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import './fakeBrowser.ts';

Object.assign(globalThis, { React });
const markdownModule = '../client/src/components/Markdown.tsx';
const { Markdown } = await import(markdownModule);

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
    const started = performance.now();
    const html = render(text);
    const took = performance.now() - started;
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
