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

export interface CodeRow extends DiffItem {
  line?: number;
  words?: DiffItem[];
  file?: string;
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
const SIGNS: Record<string, DiffItem['kind'] | undefined> = { ' ': 'same', '+': 'added', '-': 'removed' };

function diffFilePath(line: string): string | undefined {
  const path = line.slice(4).split('\t')[0]!.trim();
  if (!path || path === '/dev/null') return undefined;
  return path.replace(/^[ab]\//, '');
}

function signedRows(lines: string[]) {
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
  for (const line of patch.split('\n')) {
    const fits = (left - 4) * 2;
    if (fits <= 0 || (line.length > fits && lines.length > 1)) break;
    const start = line.slice(0, fits);
    lines.push(start);
    left -= 4 + start.length / 2;
  }
  const rows = patchRows(lines);
  return { rows, took: room - left, cut: lines.join('\n') !== patch };
}
