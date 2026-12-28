import { Component, createContext, Fragment, isValidElement, memo, useContext, type ReactNode } from 'react';
import { ADDED, END, REMOVED, patchRows, type CodeRow } from '../diff';
import { DiffTable } from '../ui/DiffTable';
import { linkify } from './format';
import { CopyIcon } from './icons';
import { HighlightedCode, MathFormula, type Room } from './RichText';

// Without the s flag a dot stops at U+2028 and U+2029, and \s+(.*)$ then backtracks over a run of
// spaces before one in quadratic time.
const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/s;
const TASK = /^\[([ xX])\]\s+(.*)$/s;
const RULE_CELL = /^:?-+:?$/;
const FENCE = /^\s*(`{3,}(?=[^`]*$)|~{3,})/;
const MATH_START = /^\s*\$\$/;
const MATH_ONE_LINE = /^\s*\$\$(.+)\$\$\s*$/;
const MATH_END = /\$\$\s*$/;
const HEADING = /^(#{1,6})\s+(.*)/s;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s*>/;
const BOLD_LINE = /^\*\*[^*\n]+\*\*:?$/;
const MAX_DEPTH = 20;
const MAX_CELLS = 10_000;
export const PAGE_ROOM = 10_000;
const TEXT_ROOM = 5_000;
const BLOCK_MARK = /^[\u0001\u0002]$/;
const MARKS = /([\u0001-\u0003])/;

const startsBlock = (line: string, math: boolean) =>
  BLOCK_MARK.test(line) ||
  FENCE.test(line) ||
  (math && MATH_START.test(line)) ||
  HEADING.test(line) ||
  RULE.test(line) ||
  QUOTE.test(line) ||
  LIST_ITEM.test(line);

const cells = (row: string) =>
  row
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());

const tableRule = (row: string, width: number) => {
  const rule = cells(row);
  return rule.length === width && rule.every((cell) => RULE_CELL.test(cell));
};

const ShowUrls = createContext(false);

export const Markdown = memo(function Markdown({ text, urls = false, room }: { text: string; urls?: boolean; room?: Room }) {
  return (
    <div className="markdown">
      <ShowUrls.Provider value={urls}>
        <AsTyped text={text}>
          <Blocks text={text} math={!urls} room={room} />
        </AsTyped>
      </ShowUrls.Provider>
    </div>
  );
});

function Link({ url, children }: { url: string; children: ReactNode }) {
  const show = useContext(ShowUrls);
  return (
    <>
      <a href={url} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
      {show && ` (${url})`}
    </>
  );
}

let cellsLeft = 0;
let pageRoom: Room | undefined;

const Blocks = ({ text, math, room }: { text: string; math: boolean; room?: Room }) => {
  if (room && room.left <= 0) return <pre className="markdown-typed">{text}</pre>;
  cellsLeft = MAX_CELLS;
  pageRoom = room ?? { left: TEXT_ROOM };
  const drawn = blocks(text.replace(/\r\n?/g, '\n').split('\n'), 0, math);
  if (room) room.left -= size(drawn) + (text.match(OPENERS)?.length ?? 0) / 4;
  return drawn;
};

function size(node: ReactNode): number {
  if (Array.isArray(node)) return node.reduce((n: number, part) => n + size(part), 0);
  if (!isValidElement<{ children?: ReactNode; rows?: (CodeRow | null)[] }>(node)) return 0;
  if (node.type === DiffTable) return node.props.rows!.reduce((n, row) => n + 4 + (row ? row.text.length / 2 : 0), 0);
  return (node.type === Fragment ? 0 : 1) + size(node.props.children);
}

class AsTyped extends Component<{ text: string; children: ReactNode }, { failed: boolean; text: string }> {
  state = { failed: false, text: this.props.text };

  static getDerivedStateFromProps(props: { text: string }, state: { failed: boolean; text: string }) {
    return props.text === state.text ? null : { failed: false, text: props.text };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? <pre>{this.props.text}</pre> : this.props.children;
  }
}

function blocks(lines: string[], level = 0, math = true): ReactNode[] {
  if (level > MAX_DEPTH) return [<p key={0}>{inline(lines.join('\n'), math)}</p>];
  const out: ReactNode[] = [];
  let i = 0;
  let noMathClose = false;
  while (i < lines.length) {
    const line = lines[i]!;
    const key = out.length;
    const fence = FENCE.exec(line);
    const heading = HEADING.exec(line);
    if (!line.trim()) {
      i++;
    } else if (BLOCK_MARK.test(line)) {
      let end = i + 1;
      while (end < lines.length && lines[end] !== END) end++;
      const inner = blocks(lines.slice(i + 1, end), level + 1, math);
      out.push(line === ADDED ? <ins key={key}>{inner}</ins> : <del key={key} className="markdown-removed">{inner}</del>);
      i = end + 1;
    } else if (fence) {
      let end = i + 1;
      while (end < lines.length && !lines[end]!.trim().startsWith(fence[1]!)) end++;
      const code = lines.slice(i + 1, end).join('\n');
      const lang = line.trim().slice(fence[1]!.length).trim().split(/\s/)[0]!;
      out.push(
        <div key={key} className="markdown-code">
          <div className="markdown-code-bar">
            <span>{lang || 'Code'}</span>
            <button type="button" className="btn btn-icon sm" aria-label="Copy code" title="Copy code" onClick={() => navigator.clipboard.writeText(code).catch(() => alert('Copying failed. Select the code and copy it.'))}>
              <CopyIcon width={16} height={16} />
            </button>
          </div>
          {/^(diff|patch)$/i.test(lang) ? (
            <DiffTable rows={patchRows(lines.slice(i + 1, end))} className="markdown-diff" />
          ) : (
            <pre>
              <HighlightedCode code={code} lang={lang} room={pageRoom} />
            </pre>
          )}
        </div>,
      );
      i = end + 1;
    } else if (math && MATH_START.test(line)) {
      const one = MATH_ONE_LINE.exec(line);
      if (one && !one[1]!.includes('$$') && one[1]!.trim()) {
        out.push(<MathFormula key={key} tex={one[1]!.trim()} raw={line.trim()} display room={pageRoom} />);
        i++;
        continue;
      }
      const afterOpen = line.replace(MATH_START, '');
      let matched = false;
      if (!noMathClose && !afterOpen.includes('$$')) {
        let end = i + 1;
        while (end < lines.length && !MATH_END.test(lines[end]!)) end++;
        if (end < lines.length) {
          const raw = lines.slice(i, end + 1).join('\n');
          const last = lines[end]!.replace(MATH_END, '');
          const tex = [afterOpen, ...lines.slice(i + 1, end), last].join('\n').trim();
          if (tex) {
            out.push(<MathFormula key={key} tex={tex} raw={raw} display room={pageRoom} />);
            i = end + 1;
            matched = true;
          }
        } else {
          noMathClose = true;
        }
      }
      if (!matched) {
        const paragraph = [line];
        i++;
        while (i < lines.length && lines[i]!.trim() && !startsBlock(lines[i]!, math)) paragraph.push(lines[i++]!);
        const text = paragraph.join('\n');
        out.push(
          <p key={key} className={BOLD_LINE.test(text.trim()) ? 'markdown-heading' : undefined}>
            {inline(text, math)}
          </p>,
        );
      }
    } else if (heading) {
      const Tag = `h${heading[1]!.length}` as 'h1';
      // The closing #s and spaces come off one step at a time: a single regex ending in \s*#*\s*$
      // backtracks over a long run of spaces for minutes. [^#] keeps the # step linear too.
      out.push(<Tag key={key}>{inline(heading[2]!.trimEnd().replace(/(^|[^#])#+$/, '$1').trimEnd(), math)}</Tag>);
      i++;
    } else if (RULE.test(line)) {
      out.push(<hr key={key} />);
      i++;
    } else if (QUOTE.test(line)) {
      const quoted: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i]!)) quoted.push(lines[i++]!.replace(/^\s*>\s?/, ''));
      out.push(<blockquote key={key}>{blocks(quoted, level + 1, math)}</blockquote>);
    } else if (LIST_ITEM.test(line)) {
      const [list, next] = listAt(lines, i, key, level, math);
      out.push(list);
      i = next;
    } else if (line.includes('|') && tableRule(lines[i + 1] ?? '', cells(line).length)) {
      const head = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && lines[i]!.includes('|') && (cellsLeft -= head.length) >= 0) rows.push(cells(lines[i++]!));
      out.push(
        <div key={key} className="markdown-table">
          <table>
            <thead>
              <tr>
                {head.map((cell, c) => (
                  <th key={c}>{inline(cell, math)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <tr key={r}>
                  {head.map((_, c) => (
                    <td key={c}>{inline(row[c] ?? '', math)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
    } else {
      const paragraph = [line];
      i++;
      while (i < lines.length && lines[i]!.trim() && !startsBlock(lines[i]!, math)) paragraph.push(lines[i++]!);
      const text = paragraph.join('\n');
      out.push(
        <p key={key} className={BOLD_LINE.test(text.trim()) ? 'markdown-heading' : undefined}>
          {inline(text, math)}
        </p>,
      );
    }
  }
  return out;
}

function listAt(lines: string[], start: number, key: number, level: number, math: boolean): [ReactNode, number] {
  const first = LIST_ITEM.exec(lines[start]!)!;
  const indent = first[1]!.length;
  const ordered = /\d/.test(first[2]!);
  const sameList = (line: string) => {
    const item = LIST_ITEM.exec(line);
    return item !== null && item[1]!.length === indent && /\d/.test(item[2]!) === ordered;
  };
  const indented = (line: string) => line.trim() !== '' && line.length - line.trimStart().length > indent;
  const items: Array<{ text: string; children: string[] }> = [];
  let i = start;
  while (i < lines.length) {
    const line = lines[i]!;
    if (sameList(line)) {
      items.push({ text: LIST_ITEM.exec(line)![3]!, children: [] });
    } else if (indented(line)) {
      items.at(-1)!.children.push(line);
    } else {
      let next = i;
      while (next < lines.length && !lines[next]!.trim()) next++;
      const after = lines[next] ?? '';
      if (next === i || !(sameList(after) || indented(after))) break;
      items.at(-1)!.children.push(...lines.slice(i, next));
      i = next;
      continue;
    }
    i++;
  }
  const rendered = items.map((item, n) => {
    const task = TASK.exec(item.text);
    const depth = item.children.reduce((least, c) => (c.trim() ? Math.min(least, c.length - c.trimStart().length) : least), Infinity);
    return (
      <li key={n} className={task ? 'task' : undefined}>
        {task ? (
          <>
            <input type="checkbox" checked={task[1] !== ' '} disabled aria-label={task[1] !== ' ' ? 'Done' : 'Not done'} />{' '}
            {inline(task[2]!, math)}
          </>
        ) : (
          inline(item.text, math)
        )}
        {item.children.length > 0 && blocks(item.children.map((c) => c.slice(depth)), level + 1, math)}
      </li>
    );
  });
  const list = ordered ? (
    <ol key={key} start={parseInt(first[2]!, 10)}>
      {rendered}
    </ol>
  ) : (
    <ul key={key}>{rendered}</ul>
  );
  return [list, i];
}

const INLINE = /(`{1,9})([^`]|[^`][\s\S]{0,500}?[^`])\1(?!`)|\[([^\][\n]+)\]\(([^)\s]{1,500})\)|\*\*(?=\S)([\s\S]{0,500}?\S)\*\*|\*(?=\S)([\s\S]{0,500}?\S)\*|~~(?=\S)([\s\S]{0,500}?\S)~~/g;
const INLINE_MATH = /(`{1,9})([^`]|[^`][\s\S]{0,500}?[^`])\1(?!`)|\$\$(?!\$)([\s\S]{1,2000}?)\$\$|\[([^\][\n]+)\]\(([^)\s]{1,500})\)|\*\*(?=\S)([\s\S]{0,500}?\S)\*\*|\*(?=\S)([\s\S]{0,500}?\S)\*|~~(?=\S)([\s\S]{0,500}?\S)~~/g;
const OPENERS = /[[`*~]/g;
const SAFE_URL = /^(https?:|mailto:)/i;

function inline(text: string, math = true): ReactNode[] {
  if (MARKS.test(text)) return marked(text, math);
  const out: ReactNode[] = [];
  let last = 0;
  const plain = (part: string) =>
    out.push(
      <Fragment key={out.length}>
        {part.split('\n').map((line, n) => (
          <Fragment key={n}>
            {n > 0 && <br />}
            {linkify(line)}
          </Fragment>
        ))}
      </Fragment>,
    );
  const pattern = math && text.includes('$$') ? INLINE_MATH : INLINE;
  for (const match of text.matchAll(pattern)) {
    const whole = match[0]!;
    const code = match[2];
    const formula = pattern === INLINE_MATH ? match[3] : undefined;
    const shift = pattern === INLINE_MATH ? 1 : 0;
    const label = match[3 + shift];
    const url = match[4 + shift];
    const bold = match[5 + shift];
    const italic = match[6 + shift];
    const struck = match[7 + shift];
    if (match.index > last) plain(text.slice(last, match.index));
    const key = out.length;
    if (code !== undefined) out.push(<code key={key}>{code}</code>);
    else if (formula !== undefined) {
      if (formula.trim()) out.push(<MathFormula key={key} tex={formula.trim()} raw={whole} display={false} room={pageRoom} />);
      else plain(whole);
    } else if (label !== undefined && SAFE_URL.test(url!)) {
      out.push(
        <Link key={key} url={url!}>
          {inline(label, math)}
        </Link>,
      );
    } else if (label !== undefined) plain(whole);
    else if (bold !== undefined) out.push(<strong key={key}>{inline(bold, math)}</strong>);
    else if (italic !== undefined) out.push(<em key={key}>{inline(italic, math)}</em>);
    else out.push(<del key={key}>{inline(struck!, math)}</del>);
    last = match.index + whole.length;
  }
  if (last < text.length) plain(text.slice(last));
  return out;
}

function marked(text: string, math: boolean): ReactNode[] {
  let mark = END;
  return text.split(MARKS).map((part, n) => {
    if (n % 2) {
      mark = part;
      return null;
    }
    if (!part) return null;
    if (mark === ADDED) return <ins key={n}>{inline(part, math)}</ins>;
    if (mark === REMOVED) return <del key={n} className="markdown-removed">{inline(part, math)}</del>;
    return <Fragment key={n}>{inline(part, math)}</Fragment>;
  });
}
