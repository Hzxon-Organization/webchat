export const ADDED = '\u0001';
export const REMOVED = '\u0002';
export const END = '\u0003';

export interface DiffItem {
  kind: 'same' | 'added' | 'removed';
  text: string;
}

export function diff(a: string[], b: string[]): DiffItem[] {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const same = (items: string[]) => items.map((text): DiffItem => ({ kind: 'same', text }));
  const start = same(a.slice(0, head));
  const end = same(a.slice(a.length - tail));
  a = a.slice(head, a.length - tail);
  b = b.slice(head, b.length - tail);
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

const FENCE = /^[ \t]*(```|~~~)/;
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
