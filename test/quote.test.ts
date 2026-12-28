import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { LIMITS } from '../shared/types.ts';

const quoteModule = '../client/src/quote.ts';
const { answerForRange, extractSelection, formatQuote, insertQuote } = await import(quoteModule);

class FakeNode {
  nodeType: number;
  parentElement: FakeElement | null = null;
  protected value: string;
  constructor(nodeType: number, text = '') {
    this.nodeType = nodeType;
    this.value = text;
  }
  get textContent(): string {
    return this.value;
  }
}

class FakeText extends FakeNode {
  constructor(text: string) {
    super(3, text);
  }
}

class FakeElement extends FakeNode {
  tagName: string;
  classList: { contains: (c: string) => boolean };
  private classes: Set<string>;
  private attrs: Record<string, string>;
  childNodes: FakeNode[] = [];
  checked = false;

  constructor(tag: string, opts: { classes?: string[]; attrs?: Record<string, string>; checked?: boolean } = {}, ...children: Array<FakeNode | string>) {
    super(1);
    this.tagName = tag.toUpperCase();
    this.classes = new Set(opts.classes ?? []);
    this.classList = { contains: (c) => this.classes.has(c) };
    this.attrs = opts.attrs ?? {};
    this.checked = opts.checked ?? false;
    for (const child of children) {
      const node = typeof child === 'string' ? new FakeText(child) : child;
      node.parentElement = this;
      this.childNodes.push(node);
    }
  }

  get children(): FakeElement[] {
    return this.childNodes.filter((n): n is FakeElement => n instanceof FakeElement);
  }

  get textContent(): string {
    return this.childNodes.map((c) => c.textContent).join('');
  }

  getAttribute(name: string): string | null {
    return this.attrs[name] ?? null;
  }

  matches(selector: string): boolean {
    return selector.split(',').some((part) => {
      const s = part.trim();
      if (s.startsWith('.')) return this.classes.has(s.slice(1));
      if (s.startsWith('[') && s.endsWith(']')) return s.slice(1, -1) in this.attrs;
      if (s.includes('[type="checkbox"]')) return this.tagName === 'INPUT' && this.attrs.type === 'checkbox';
      return this.tagName === s.toUpperCase();
    });
  }

  closest(selector: string): FakeElement | null {
    let cur: FakeElement | null = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  contains(target: FakeNode): boolean {
    let cur: FakeNode | null = target;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  querySelector(selector: string): FakeElement | null {
    if (selector === '.markdown-code-bar > span') {
      const bar = this.querySelector('.markdown-code-bar');
      return bar?.children.find((c) => c.tagName === 'SPAN') ?? null;
    }
    for (const child of this.children) {
      if (child.matches(selector)) return child;
      const found = child.querySelector(selector);
      if (found) return found;
    }
    return null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const out: FakeElement[] = [];
    for (const child of this.children) {
      if (child.matches(selector)) out.push(child);
      out.push(...child.querySelectorAll(selector));
    }
    return out;
  }
}

const el = (tag: string, ...children: Array<FakeNode | string>) => new FakeElement(tag, {}, ...children);

function fakeRange(opts: {
  common: FakeNode;
  start?: FakeNode;
  end?: FakeNode;
  endOffset?: number;
  collapsed?: boolean;
  fragment?: FakeNode[];
  text?: string;
}) {
  return {
    collapsed: opts.collapsed ?? false,
    commonAncestorContainer: opts.common,
    startContainer: opts.start ?? opts.common,
    endContainer: opts.end ?? opts.common,
    endOffset: opts.endOffset ?? 1,
    cloneContents: () => ({ childNodes: opts.fragment ?? [] }),
    toString: () => opts.text ?? opts.common.textContent,
  };
}

describe('formatQuote and insertQuote (R-34)', () => {
  test('prefixes each line with > and preserves blank lines inside a multi-line quote', () => {
    assert.equal(formatQuote('One sentence.'), '> One sentence.');
    assert.equal(formatQuote('First line\nSecond line'), '> First line\n> Second line');
    assert.equal(formatQuote('Para one\r\n\r\nPara two'), '> Para one\n>\n> Para two');
    assert.equal(formatQuote('\n  indented()\n\n'), '>   indented()');
    assert.equal(formatQuote('   \n\t  '), '');
  });

  test('inserts a quote into an empty box with an empty line after it and cursor there', () => {
    const res = insertQuote('', 'Keep the server blind.');
    assert.equal(res.text, '> Keep the server blind.\n\n');
    assert.equal(res.caret, res.text.length);
  });

  test('keeps text typed before and separates quotes cleanly when quoting several times', () => {
    const first = insertQuote('My thoughts:', 'First point');
    assert.equal(first.text, 'My thoughts:\n\n> First point\n\n');
    assert.equal(first.caret, first.text.length);

    const second = insertQuote(first.text, 'Second point');
    assert.equal(second.text, 'My thoughts:\n\n> First point\n\n> Second point\n\n');
    assert.equal(second.caret, second.text.length);

    const afterLine = insertQuote('Intro\n', 'Third point');
    assert.equal(afterLine.text, 'Intro\n\n> Third point\n\n');
    assert.equal(afterLine.caret, afterLine.text.length);
  });

  test('counts quoted text toward the 4,000-character message limit without truncating', () => {
    const long = 'a'.repeat(LIMITS.messageLength);
    const res = insertQuote('Note', long);
    assert.ok(res.text.length > LIMITS.messageLength);
    assert.ok(res.text.includes(`> ${long}`));
  });
});

describe('extractSelection and answerForRange (R-34)', () => {
  test('formats paragraphs, unordered lists, ordered lists, nested lists, and task lists', () => {
    const md = new FakeElement('div', { classes: ['markdown'] }, el('p', 'First paragraph.'), el('p', 'Second paragraph.'));
    assert.equal(
      formatQuote(extractSelection(fakeRange({ common: md, fragment: md.childNodes }))),
      '> First paragraph.\n>\n> Second paragraph.',
    );

    const ul = el('ul', el('li', 'Alpha'), el('li', 'Beta', el('ul', el('li', 'Nested'))));
    assert.equal(
      formatQuote(extractSelection(fakeRange({ common: ul, fragment: ul.childNodes }))),
      '> - Alpha\n> - Beta\n>   - Nested',
    );

    const ol = new FakeElement('ol', { attrs: { start: '1' } }, el('li', 'One'), el('li', 'Two'), el('li', 'Three'));
    const partialOl = fakeRange({
      common: ol,
      start: ol.children[1]!.childNodes[0]!,
      end: ol.children[2]!.childNodes[0]!,
      fragment: [ol.children[1]!, ol.children[2]!],
    });
    assert.equal(formatQuote(extractSelection(partialOl)), '> 2. Two\n> 3. Three');

    const tasks = el(
      'ul',
      new FakeElement('li', { classes: ['task'] }, new FakeElement('input', { attrs: { type: 'checkbox' }, checked: true }), ' Done'),
      new FakeElement('li', { classes: ['task'] }, new FakeElement('input', { attrs: { type: 'checkbox' }, checked: false }), ' Todo'),
    );
    assert.equal(
      formatQuote(extractSelection(fakeRange({ common: tasks, fragment: tasks.childNodes }))),
      '> - [x] Done\n> - [ ] Todo',
    );
  });

  test('formats code blocks as fenced code quotes without the code bar and skips diffs', () => {
    const codeBox = new FakeElement(
      'div',
      { classes: ['markdown-code'] },
      new FakeElement('div', { classes: ['markdown-code-bar'] }, el('span', 'ts'), el('button', 'Copy')),
      el('pre', el('code', 'const a = 1;\n  const b = 2;')),
    );
    const md = new FakeElement('div', { classes: ['markdown'] }, codeBox);

    assert.equal(
      formatQuote(extractSelection(fakeRange({ common: md, fragment: [codeBox] }))),
      '> ```ts\n> const a = 1;\n>   const b = 2;\n> ```',
    );

    // Selection wholly inside <pre><code>
    const codeNode = codeBox.querySelector('code')!.childNodes[0]!;
    assert.equal(
      formatQuote(extractSelection(fakeRange({ common: codeNode, text: 'const a = 1;\n  const b = 2;' }))),
      '> ```ts\n> const a = 1;\n>   const b = 2;\n> ```',
    );

    // Code containing triple backticks uses a 4-backtick fence
    const nestedTicks = new FakeElement(
      'div',
      { classes: ['markdown-code'] },
      new FakeElement('div', { classes: ['markdown-code-bar'] }, el('span', 'Code')),
      el('pre', el('code', '```md\nhi\n```')),
    );
    assert.equal(
      formatQuote(extractSelection(fakeRange({ common: nestedTicks, fragment: [nestedTicks] }))),
      '> ````\n> ```md\n> hi\n> ```\n> ````',
    );

    // Diff block inside markdown is not quotable
    const diffBox = new FakeElement(
      'div',
      { classes: ['markdown-code'] },
      new FakeElement('div', { classes: ['markdown-code-bar'] }, el('span', 'diff')),
      new FakeElement('table', { classes: ['markdown-diff'] }, el('tr', el('td', '+added'))),
    );
    const diffCell = diffBox.querySelector('td')!.childNodes[0]!;
    assert.equal(extractSelection(fakeRange({ common: diffCell, text: '+added' })), '');
    assert.equal(extractSelection(fakeRange({ common: diffBox, fragment: [diffBox] })), '');
  });

  test("quotes a formula once, as the TeX it came from (K-474)", () => {
    const formula = (source: string) => el('span', el('math', el('semantics', el('mrow', el('mi', 'x'), el('mn', '2')), el('annotation', source))));
    const line = el('p', 'Energy ', formula('x^2'), ' grows');
    const block = el('div', formula('\\frac{a}{b}'));
    const answer = el('div', line, block);
    assert.equal(extractSelection(fakeRange({ common: answer, fragment: [line, block] })), 'Energy $$x^2$$ grows\n\n$$\\frac{a}{b}$$');
    assert.equal(extractSelection(fakeRange({ common: line, fragment: line.childNodes })), 'Energy $$x^2$$ grows');
    const cut = el('p', el('span', el('math', el('semantics', el('mrow', el('mi', 'x'))))));
    assert.equal(extractSelection(fakeRange({ common: cut, fragment: [cut] })), 'x', 'a selection that ends inside a formula keeps its letters');
  });

  test('only accepts selections inside one agent answer, never user messages or steps', () => {
    const answerText = new FakeText('Agent reply');
    const answer = new FakeElement('div', { attrs: { 'data-agent-answer': '' } }, el('p', answerText));
    const meta = new FakeElement('span', { classes: ['bubble-meta'] }, '12:00');
    const agentBubble = new FakeElement('div', { classes: ['bubble'] }, answer, meta);
    const userText = new FakeText('My question');
    const userBubble = new FakeElement('div', { classes: ['bubble'] }, el('span', userText));
    const stepText = new FakeText('Ran npm test');
    const step = new FakeElement('div', { classes: ['steps'] }, el('p', stepText));
    const container = el('div', userBubble, step, agentBubble);

    assert.equal(answerForRange(fakeRange({ common: answerText }), container), answer);
    assert.equal(
      answerForRange(fakeRange({ common: agentBubble, start: answerText, end: meta, endOffset: 0 }), container),
      answer,
      'triple-click ending at offset 0 of timestamp stays inside the answer',
    );
    assert.equal(answerForRange(fakeRange({ common: userText }), container), null);
    assert.equal(answerForRange(fakeRange({ common: stepText }), container), null);
    assert.equal(
      answerForRange(fakeRange({ common: container, start: answerText, end: userText }), container),
      null,
    );
  });
});
