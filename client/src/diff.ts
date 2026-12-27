export const ADDED = '\u0001';
export const REMOVED = '\u0002';
export const END = '\u0003';

export interface DiffItem {
  kind: 'same' | 'added' | 'removed';
  text: string;
}

const MAX_CELLS = 1_000_000;

export function diff(a: string[], b: string[]): DiffItem[] {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const all = (kind: DiffItem['kind'], items: string[]) => items.map((text): DiffItem => ({ kind, text }));
  const start = all('same', a.slice(0, head));
  const end = all('same', a.slice(a.length - tail));
  a = a.slice(head, a.length - tail);
  b = b.slice(head, b.length - tail);
  if (a.length * b.length > MAX_CELLS) return start.concat(all('removed', a), all('added', b), end);
  const common = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i]![j] = a[i] === b[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
    }
  }
  const items = start;
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      items.push({ kind: 'same', text: a[i++]! });
      j++;
    } else if (j < b.length && (i === a.length || common[i]![j + 1]! >= common[i + 1]![j]!)) {
      items.push({ kind: 'added', text: b[j++]! });
    } else {
      items.push({ kind: 'removed', text: a[i++]! });
    }
  }
  return items.concat(end);
}

const FENCE = /^[ \t]*(`{3,}(?=[^`\n]*$)|~{3,})/;
const PREFIX = /^[ \t]*(?:(?:#{1,6}|>|[-*+]|\d+[.)])[ \t]+)*(?:\[[ xX]\][ \t]+)?/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const TICKS = /`+/y;
const prose = (line: string) => line.trim() !== '' && !/^\s/.test(line) && PREFIX.exec(line)![0] === '' && !FENCE.test(line) && !RULE.test(line) && !line.includes('|');

type Unit = { start: number; end: number; block: boolean };

export function unitsOf(text: string) {
  const units: Unit[] = [];
  const lineAt = (at: number) => {
    const end = text.indexOf('\n', at);
    return text.slice(at, end < 0 ? undefined : end);
  };
  let start = -1;
  const close = (at: number) => {
    while (at > start && /\s/.test(text[at - 1]!)) at--;
    if (start >= 0 && at > start) units.push({ start, end: at, block: false });
    start = -1;
  };
  let line = 0;
  let i = 0;
  while (i < text.length) {
    if (i === line && start < 0) {
      const row = lineAt(i);
      const fence = FENCE.exec(row);
      if (fence) {
        let end = text.indexOf('\n', i);
        while (end >= 0 && !lineAt(end + 1).trim().startsWith(fence[1]!)) end = text.indexOf('\n', end + 1);
        end = end < 0 ? text.length : end + 1 + lineAt(end + 1).length;
        units.push({ start: i, end, block: true });
        i = line = end + 1;
        continue;
      }
      i += /^[\s|:*_-]+$/.test(row) ? row.length : PREFIX.exec(row)![0].length;
      if (i === text.length) break;
    }
    const ch = text[i]!;
    if (ch === '\n') {
      if (!(prose(lineAt(line)) && prose(lineAt(i + 1)))) close(i);
      i = line = i + 1;
    } else if (ch === '|') {
      close(i);
      i++;
    } else if (ch === '`') {
      TICKS.lastIndex = i;
      const ticks = TICKS.exec(text)![0];
      const end = text.indexOf(ticks, i + ticks.length);
      if (start < 0) start = i;
      i = end < 0 ? i + ticks.length : end + ticks.length;
    } else if (/\s/.test(ch)) {
      i++;
    } else {
      if (start < 0) start = i;
      i++;
      if ('.!?'.includes(ch)) {
        while (i < text.length && `"')]*_~`.includes(text[i]!)) i++;
        if (i === text.length || /\s/.test(text[i]!)) close(i);
      }
    }
  }
  close(text.length);
  return units;
}

export function changeMarks(before: string, after: string) {
  const strip = (text: string) => text.replace(/[\u0001-\u0003]/g, '');
  before = strip(before);
  after = strip(after);
  const a = unitsOf(before);
  const b = unitsOf(after);
  const keys = (text: string, units: Unit[]) => units.map((u) => text.slice(u.start, u.end).replace(/\s+/g, ' '));
  const wrap = (mark: string, text: string, u: Unit) => {
    const part = text.slice(u.start, u.end);
    return u.block ? `\n${mark}\n${part}\n${END}\n` : `${mark}${part}${END}`;
  };

  let out = '';
  let copied = 0;
  const copyTo = (at: number) => {
    out += after.slice(copied, at);
    copied = at;
  };
  let removed: string[] = [];
  let added: Unit[] = [];
  const settle = (next?: Unit) => {
    const at = added[0] ?? next;
    if (removed.length) {
      copyTo(at ? at.start : after.length);
      out += at ? removed.join(' ') + (at.block ? '\n' : ' ') : (after ? '\n\n' : '') + removed.join(' ');
    }
    for (const u of added) {
      copyTo(u.start);
      out += wrap(ADDED, after, u);
      copied = u.end;
    }
    removed = [];
    added = [];
  };
  let i = 0;
  let j = 0;
  for (const { kind } of diff(keys(before, a), keys(after, b))) {
    if (kind === 'removed') removed.push(wrap(REMOVED, before, a[i++]!));
    else if (kind === 'added') added.push(b[j++]!);
    else {
      settle(b[j]);
      i++;
      j++;
    }
  }
  settle();
  copyTo(after.length);
  return out;
}

export interface CodeRow extends DiffItem {
  line?: number;
  words?: DiffItem[];
  file?: string;
  cut?: true;
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
const SIGNS: Record<string, DiffItem['kind'] | undefined> = { ' ': 'same', '+': 'added', '-': 'removed' };

function diffFilePath(line: string): string | undefined {
  const path = line.slice(4).split('\t')[0]!.trim();
  if (!path || path === '/dev/null') return undefined;
  return path.replace(/^[ab]\//, '');
}

export function signedRows(lines: string[]) {
  const rows: (CodeRow | null)[] = [];
  let at: [number, number] | undefined;
  let inHunk = false;
  let currentFile: string | undefined;
  lines.forEach((line, i) => {
    if (line.startsWith('@@')) {
      if (inHunk) rows.push(null);
      const hunk = HUNK.exec(line);
      at = hunk ? [Number(hunk[1]), Number(hunk[2])] : undefined;
      inHunk = true;
      return;
    }
    if (line.startsWith('\\')) return;
    const isOld = line.startsWith('--- ') && lines[i + 1]?.startsWith('+++ ');
    const isNew = line.startsWith('+++ ') && lines[i - 1]?.startsWith('--- ');
    if (isOld) {
      const next = diffFilePath(lines[i + 1]!);
      currentFile = next ?? diffFilePath(line);
    } else if (isNew) {
      const next = diffFilePath(line);
      if (next) currentFile = next;
    } else if (line.startsWith('diff --git ')) {
      const parts = line.trim().split(/\s+/);
      const last = parts[parts.length - 1];
      if (last) currentFile = last.replace(/^b\//, '');
    }
    const header = isOld || isNew;
    const kind = header ? undefined : SIGNS[line[0] ?? (inHunk ? ' ' : '')];
    if (!kind) {
      rows.push({ kind: 'same', text: line });
      inHunk = false;
      return;
    }
    rows.push({ kind, text: line.slice(1), line: at?.[kind === 'removed' ? 0 : 1], ...(currentFile ? { file: currentFile } : {}) });
    if (at && kind !== 'added') at[0]++;
    if (at && kind !== 'removed') at[1]++;
  });
  return rows;
}

function beforeAfterRows(lines: string[]): CodeRow[] {
  const pick = (sign: string) => lines.filter((l) => l.startsWith(sign)).map((l) => l.slice(2));
  const rows: CodeRow[] = [];
  let removed: CodeRow[] = [];
  let added: CodeRow[] = [];
  for (const item of diff(pick('- '), pick('+ '))) {
    if (item.kind === 'removed') removed.push(item);
    else if (item.kind === 'added') added.push(item);
    else {
      rows.push(...removed, ...added, item);
      [removed, added] = [[], []];
    }
  }
  return rows.concat(removed, added);
}

const tokens = (text: string) => text.match(/\w+|\s+|[^\w\s]/g) ?? [];
const WORD_CELLS = 1_000_000;

function markWords(rows: (CodeRow | null)[]) {
  let cells = WORD_CELLS;
  for (let i = 0; i < rows.length; ) {
    let removed = i;
    while (rows[removed]?.kind === 'removed') removed++;
    let added = removed;
    while (rows[added]?.kind === 'added') added++;
    for (let k = 0; k < Math.min(removed - i, added - removed); k++) {
      const [was, now] = [rows[i + k]!, rows[removed + k]!];
      const [a, b] = [tokens(was.text), tokens(now.text)];
      cells -= a.length * b.length;
      if (cells < 0) continue;
      const items = diff(a, b);
      const kept = items.reduce((n, w) => n + (w.kind === 'same' ? w.text.trim().length : 0), 0);
      if (kept * 2 < Math.max(was.text.trim().length, now.text.trim().length)) continue;
      was.words = items.filter((w) => w.kind !== 'added');
      now.words = items.filter((w) => w.kind !== 'removed');
    }
    i = Math.max(added, i + 1);
  }
  return rows;
}

export const patchRows = (lines: string[]) => markWords(signedRows(lines));

export function patchStart(patch: string, room: number) {
  const lines: string[] = [];
  let left = room;
  let sliced = false;
  for (const line of patch.split('\n')) {
    const fits = (left - 4) * 2;
    if (fits <= 0 || (line.length > fits && lines.length > 1)) break;
    const start = line.slice(0, fits);
    sliced = start !== line;
    lines.push(start);
    left -= 4 + start.length / 2;
  }
  const rows = patchRows(lines);
  const last = rows.at(-1);
  if (sliced && last) last.cut = true;
  return { rows, took: room - left, cut: lines.join('\n') !== patch };
}

export function codeRows(detail: string): (CodeRow | null)[] {
  const lines = detail.replace(/\n$/, '').split('\n');
  const hunk = lines.findIndex((l) => HUNK.test(l));
  if (hunk >= 0) return patchRows(lines.slice(hunk));
  if (lines.every((l) => l.startsWith('+ ') || l.startsWith('- '))) return markWords(beforeAfterRows(lines));
  return lines.map((text, i) => ({ kind: 'same', text, line: i + 1 }));
}
