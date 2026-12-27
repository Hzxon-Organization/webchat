export function formatQuote(selected: string): string {
  const lines = selected.replace(/\r\n?/g, '\n').split('\n');
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start]!.trim() === '') start++;
  while (end > start && lines[end - 1]!.trim() === '') end--;
  if (start === end) return '';
  return lines
    .slice(start, end)
    .map((line) => (line.trim() === '' ? '>' : `> ${line}`))
    .join('\n');
}

export function insertQuote(draft: string, selected: string): { text: string; caret: number } {
  const quoted = formatQuote(selected);
  if (!quoted) return { text: draft, caret: draft.length };
  const prefix = draft.length === 0 ? '' : draft.endsWith('\n\n') ? '' : draft.endsWith('\n') ? '\n' : '\n\n';
  const text = `${draft}${prefix}${quoted}\n\n`;
  return { text, caret: text.length };
}

function fencedCode(code: string, lang: string): string {
  let body = code.replace(/\r\n?/g, '\n');
  if (body.startsWith('\n')) body = body.slice(1);
  if (body.endsWith('\n')) body = body.slice(0, -1);
  const runs = body.match(/`+/g);
  const longest = runs ? Math.max(...runs.map((r) => r.length)) : 0;
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}${lang}\n${body}\n${fence}`;
}

function inlineCode(text: string): string {
  if (!text) return '';
  const runs = text.match(/`+/g);
  const longest = runs ? Math.max(...runs.map((r) => r.length)) : 0;
  const ticks = '`'.repeat(longest + 1);
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${ticks}${pad}${text}${pad}${ticks}`;
}

function codeLangOf(codeBox: Element | null): string {
  const label = codeBox?.querySelector('.markdown-code-bar > span')?.textContent?.trim() ?? '';
  return label && label !== 'Code' ? label : '';
}

function elementOf(node: Node | null): Element | null {
  if (!node) return null;
  return node.nodeType === 1 ? (node as Element) : node.parentElement;
}

const SKIP_SELECTOR = '.markdown-code-bar, .markdown-diff, button, svg';
const BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'SECTION', 'ARTICLE']);

function tex(math: Element) {
  const source = math.querySelector('annotation')?.textContent?.trim();
  return source && `$$${source}$$`;
}

function renderInline(nodes: ArrayLike<Node>): string {
  let out = '';
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!;
    if (node.nodeType === 3) {
      out += node.textContent ?? '';
    } else if (node.nodeType === 1) {
      const el = node as Element;
      if (el.matches(SKIP_SELECTOR)) continue;
      if (el.tagName === 'BR') out += '\n';
      else if (el.tagName === 'CODE') out += inlineCode(el.textContent ?? '');
      else if (el.tagName === 'INPUT') continue;
      else if (el.matches('math')) out += tex(el) ?? renderInline(el.childNodes);
      else out += renderInline(el.childNodes);
    }
  }
  return out;
}

function renderListItem(li: Element, marker: string, depth: number): string {
  const pad = '  '.repeat(depth);
  const inlineParts: Node[] = [];
  const nestedBlocks: string[] = [];
  for (let i = 0; i < li.childNodes.length; i++) {
    const child = li.childNodes[i]!;
    if (child.nodeType === 1) {
      const el = child as Element;
      if (el.tagName === 'UL' || el.tagName === 'OL') {
        const sub = renderList(el, depth + 1);
        if (sub) nestedBlocks.push(sub);
        continue;
      }
      if (el.tagName === 'DIV' && el.classList.contains('markdown-code')) {
        const block = renderCodeBox(el);
        if (block) nestedBlocks.push(block.split('\n').map((l) => `${pad}  ${l}`).join('\n'));
        continue;
      }
      if (el.tagName === 'BLOCKQUOTE') {
        const quoted = formatQuote(renderNodes(el.childNodes));
        if (quoted) nestedBlocks.push(quoted.split('\n').map((l) => `${pad}  ${l}`).join('\n'));
        continue;
      }
      if (el.tagName === 'P') {
        const text = renderInline(el.childNodes).trim();
        if (text) nestedBlocks.push(`${pad}  ${text}`);
        continue;
      }
    }
    inlineParts.push(child);
  }
  let lead = marker;
  if (li.classList.contains('task')) {
    const box = li.querySelector('input[type="checkbox"]') as HTMLInputElement | null;
    if (box) lead = `${marker}[${box.checked ? 'x' : ' '}] `;
  }
  const own = renderInline(inlineParts).trim();
  const head = own ? `${pad}${lead}${own}` : nestedBlocks.length ? `${pad}${lead}`.trimEnd() : '';
  return [head, ...nestedBlocks].filter(Boolean).join('\n');
}

function renderList(list: Element, depth = 0): string {
  const ordered = list.tagName === 'OL';
  const start = ordered ? Number(list.getAttribute('start') || '1') || 1 : 1;
  const items: string[] = [];
  let index = 0;
  for (let i = 0; i < list.children.length; i++) {
    const child = list.children[i]!;
    if (child.tagName !== 'LI') continue;
    const marker = ordered ? `${start + index}. ` : '- ';
    index++;
    const rendered = renderListItem(child, marker, depth);
    if (rendered) items.push(rendered);
  }
  return items.join('\n');
}

function renderCodeBox(el: Element): string {
  if (el.querySelector('.markdown-diff')) return '';
  const pre = el.querySelector('pre');
  if (!pre) return '';
  const code = pre.textContent ?? '';
  if (!code.trim()) return '';
  return fencedCode(code, codeLangOf(el));
}

function renderTable(table: Element): string {
  const rows: string[] = [];
  const trs = table.querySelectorAll('tr');
  for (let i = 0; i < trs.length; i++) {
    const cells: string[] = [];
    for (let j = 0; j < trs[i]!.children.length; j++) {
      cells.push(renderInline(trs[i]!.children[j]!.childNodes).trim());
    }
    if (cells.some(Boolean)) rows.push(`| ${cells.join(' | ')} |`);
  }
  return rows.join('\n');
}

function renderNodes(
  nodes: ArrayLike<Node>,
  listContext?: { ordered: boolean; start: number },
): string {
  const blocks: string[] = [];
  let inlineBuf = '';
  let listIndex = 0;

  const flushInline = () => {
    const trimmed = inlineBuf.replace(/^\n+|\n+$/g, '');
    if (trimmed.trim()) blocks.push(trimmed);
    inlineBuf = '';
  };

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!;
    if (node.nodeType === 3) {
      inlineBuf += node.textContent ?? '';
      continue;
    }
    if (node.nodeType !== 1) continue;
    const el = node as Element;
    if (el.matches(SKIP_SELECTOR)) continue;

    if (el.tagName === 'BR') {
      inlineBuf += '\n';
    } else if (el.tagName === 'CODE') {
      inlineBuf += inlineCode(el.textContent ?? '');
    } else if (el.tagName === 'HR') {
      flushInline();
      blocks.push('---');
    } else if (el.tagName === 'DIV' && el.classList.contains('markdown-code')) {
      flushInline();
      const block = renderCodeBox(el);
      if (block) blocks.push(block);
    } else if (el.tagName === 'PRE') {
      flushInline();
      const code = el.textContent ?? '';
      if (code.trim()) blocks.push(fencedCode(code, codeLangOf(el.closest('.markdown-code'))));
    } else if (el.tagName === 'UL' || el.tagName === 'OL') {
      flushInline();
      const list = renderList(el);
      if (list) blocks.push(list);
    } else if (el.tagName === 'LI') {
      flushInline();
      const marker = listContext?.ordered ? `${listContext.start + listIndex}. ` : '- ';
      listIndex++;
      const item = renderListItem(el, marker, 0);
      if (item) {
        if (blocks.length > 0 && listIndex > 1) blocks[blocks.length - 1] += `\n${item}`;
        else blocks.push(item);
      }
    } else if (el.tagName === 'BLOCKQUOTE') {
      flushInline();
      const quoted = formatQuote(renderNodes(el.childNodes));
      if (quoted) blocks.push(quoted);
    } else if (el.tagName === 'TABLE') {
      flushInline();
      const table = renderTable(el);
      if (table) blocks.push(table);
    } else if (BLOCK_TAGS.has(el.tagName)) {
      flushInline();
      const inner = renderNodes(el.childNodes);
      if (inner) blocks.push(inner);
    } else {
      inlineBuf += renderInline([el]);
    }
  }
  flushInline();
  return blocks.join('\n\n');
}

export function extractSelection(range: Range): string {
  if (range.collapsed) return '';
  const common = elementOf(range.commonAncestorContainer);
  if (!common || common.closest('.markdown-diff, .markdown-code-bar')) return '';

  const pre = common.closest('pre');
  if (pre) {
    const code = range.toString();
    if (!code.trim()) return '';
    return fencedCode(code, codeLangOf(pre.closest('.markdown-code')));
  }

  let listContext: { ordered: boolean; start: number } | undefined;
  if (common.tagName === 'UL' || common.tagName === 'OL') {
    const ordered = common.tagName === 'OL';
    let start = ordered ? Number(common.getAttribute('start') || '1') || 1 : 1;
    if (ordered) {
      const startLi = elementOf(range.startContainer)?.closest('li');
      if (startLi && startLi.parentElement === common) {
        let idx = 0;
        for (let i = 0; i < common.children.length; i++) {
          if (common.children[i] === startLi) break;
          if (common.children[i]!.tagName === 'LI') idx++;
        }
        start += idx;
      }
    }
    listContext = { ordered, start };
  }

  const frag = range.cloneContents();
  return renderNodes(frag.childNodes, listContext);
}

export function answerForRange(range: Range, container: Element): Element | null {
  if (range.collapsed) return null;
  const startEl = elementOf(range.startContainer);
  const startAnswer = startEl?.closest('[data-agent-answer]') ?? null;
  if (!startAnswer || !container.contains(startAnswer)) return null;
  if (startEl?.closest('.markdown-diff')) return null;

  const endEl = elementOf(range.endContainer);
  const endAnswer = endEl?.closest('[data-agent-answer]') ?? null;
  if (endAnswer === startAnswer) {
    return endEl?.closest('.markdown-diff') ? null : startAnswer;
  }
  // Triple-clicking the last line of an answer can place the range end at offset 0 of the
  // immediately following sibling (e.g. the timestamp). Accept that when start is inside the answer.
  if (range.endOffset === 0 && !endAnswer && startAnswer.parentElement?.contains(range.endContainer)) {
    return startAnswer;
  }
  return null;
}
