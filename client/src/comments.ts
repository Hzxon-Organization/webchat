import type { CodeRow } from './diff';

export interface LineComment {
  path: string;
  line: number;
  removed: boolean;
  text: string;
  note: string;
  stale?: boolean;
}

export const isAt = (comment: LineComment, row: CodeRow) => comment.line === row.line && comment.removed === (row.kind === 'removed') && comment.text === row.text;

export const written = (comments: LineComment[]) => comments.filter((c) => c.note.trim());

export const placeOf = ({ path, line, removed }: LineComment) => `${path}, ${removed ? 'removed ' : ''}line ${line}`;

export const commentsText = (comments: LineComment[]) =>
  written(comments)
    .sort((a, b) => (a.path === b.path ? a.line - b.line : a.path < b.path ? -1 : 1))
    .map((c) => `${placeOf(c)}${c.stale ? ' (line has changed since)' : ''}:\n> ${c.text}\n${c.note.trim()}`)
    .join('\n\n')
    .trim();
