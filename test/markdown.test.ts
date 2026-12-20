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
    assert.ok(html.includes(`<p>${'&gt;'.repeat(9_999 - 21)}</p>`));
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
