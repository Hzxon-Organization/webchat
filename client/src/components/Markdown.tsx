import { Component, createContext, Fragment, memo, useContext, type ReactNode } from 'react';
import { ADDED, END, REMOVED, patchRows } from '../diff';
import { DiffTable } from '../ui/DiffTable';
import { linkify } from './format';
import { CopyIcon } from './icons';

// Without the s flag a dot stops at U+2028 and U+2029, and \s+(.*)$ then backtracks over a run of
// spaces before one in quadratic time.
const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/s;
const TASK = /^\[([ xX])\]\s+(.*)$/s;
const RULE_CELL = /^:?-+:?$/;
const FENCE = /^\s*(```|~~~)/;
const HEADING = /^(#{1,6})\s+(.*)/s;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s*>/;
const BOLD_LINE = /^\*\*[^*\n]+\*\*:?$/;
const MAX_DEPTH = 20;
const MAX_CELLS = 10_000;
const BLOCK_MARK = /^[\u0001\u0002]$/;
const MARKS = /([\u0001-\u0003])/;

const startsBlock = (line: string) =>
  BLOCK_MARK.test(line) || FENCE.test(line) || HEADING.test(line) || RULE.test(line) || QUOTE.test(line) || LIST_ITEM.test(line);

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

export const Markdown = memo(function Markdown({ text, urls = false }: { text: string; urls?: boolean }) {
  return (
    <div className="markdown">
      <ShowUrls.Provider value={urls}>
        <AsTyped key={text} text={text}>
          <Blocks text={text} />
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

const Blocks = ({ text }: { text: string }) => {
  cellsLeft = MAX_CELLS;
  return blocks(text.replace(/\r\n?/g, '\n').split('\n'));
};

class AsTyped extends Component<{ text: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? <pre>{this.props.text}</pre> : this.props.children;
  }
}

function blocks(lines: string[], level = 0): ReactNode[] {
  if (level > MAX_DEPTH) return [<p key={0}>{inline(lines.join('\n'))}</p>];
  const out: ReactNode[] = [];
  let i = 0;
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
      const inner = blocks(lines.slice(i + 1, end), level + 1);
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
              <code>{code}</code>
            </pre>
          )}
        </div>,
      );
      i = end + 1;
    } else if (heading) {
      const Tag = `h${heading[1]!.length}` as 'h1';
      // The closing #s and spaces come off one step at a time: a single regex ending in \s*#*\s*$
      // backtracks over a long run of spaces for minutes. [^#] keeps the # step linear too.
      out.push(<Tag key={key}>{inline(heading[2]!.trimEnd().replace(/(^|[^#])#+$/, '$1').trimEnd())}</Tag>);
      i++;
    } else if (RULE.test(line)) {
      out.push(<hr key={key} />);
      i++;
    } else if (QUOTE.test(line)) {
      const quoted: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i]!)) quoted.push(lines[i++]!.replace(/^\s*>\s?/, ''));
      out.push(<blockquote key={key}>{blocks(quoted, level + 1)}</blockquote>);
    } else if (LIST_ITEM.test(line)) {
      const [list, next] = listAt(lines, i, key, level);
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
                  <th key={c}>{inline(cell)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <tr key={r}>
                  {head.map((_, c) => (
                    <td key={c}>{inline(row[c] ?? '')}</td>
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
      while (i < lines.length && lines[i]!.trim() && !startsBlock(lines[i]!)) paragraph.push(lines[i++]!);
      const text = paragraph.join('\n');
      out.push(
        <p key={key} className={BOLD_LINE.test(text.trim()) ? 'markdown-heading' : undefined}>
          {inline(text)}
        </p>,
      );
    }
  }
  return out;
}

function listAt(lines: string[], start: number, key: number, level: number): [ReactNode, number] {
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
    } else if (line.trim() || !(sameList(lines[i + 1] ?? '') || indented(lines[i + 1] ?? ''))) {
      break;
    }
    i++;
  }
  const rendered = items.map((item, n) => {
    const task = TASK.exec(item.text);
    const depth = Math.min(...item.children.map((c) => c.length - c.trimStart().length));
    return (
      <li key={n} className={task ? 'task' : undefined}>
        {task ? (
          <>
            <input type="checkbox" checked={task[1] !== ' '} disabled aria-label={task[1] !== ' ' ? 'Done' : 'Not done'} />{' '}
            {inline(task[2]!)}
          </>
        ) : (
          inline(item.text)
        )}
        {item.children.length > 0 && blocks(item.children.map((c) => c.slice(depth)), level + 1)}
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
const SAFE_URL = /^(https?:|mailto:)/i;

function inline(text: string): ReactNode[] {
  if (MARKS.test(text)) return marked(text);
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
  for (const match of text.matchAll(INLINE)) {
    const [whole, , code, label, url, bold, italic, struck] = match;
    if (match.index > last) plain(text.slice(last, match.index));
    const key = out.length;
    if (code !== undefined) out.push(<code key={key}>{code}</code>);
    else if (label !== undefined && SAFE_URL.test(url!)) {
      out.push(
        <Link key={key} url={url!}>
          {inline(label)}
        </Link>,
      );
    } else if (label !== undefined) plain(whole);
    else if (bold !== undefined) out.push(<strong key={key}>{inline(bold)}</strong>);
    else if (italic !== undefined) out.push(<em key={key}>{inline(italic)}</em>);
    else out.push(<del key={key}>{inline(struck!)}</del>);
    last = match.index + whole.length;
  }
  if (last < text.length) plain(text.slice(last));
  return out;
}

function marked(text: string): ReactNode[] {
  let mark = END;
  return text.split(MARKS).map((part, n) => {
    if (n % 2) {
      mark = part;
      return null;
    }
    if (!part) return null;
    if (mark === ADDED) return <ins key={n}>{inline(part)}</ins>;
    if (mark === REMOVED) return <del key={n} className="markdown-removed">{inline(part)}</del>;
    return <Fragment key={n}>{inline(part)}</Fragment>;
  });
}
