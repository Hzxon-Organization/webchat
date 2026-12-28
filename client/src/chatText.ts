export interface Span {
  style: 'plain' | 'bold' | 'italic' | 'code' | 'block' | 'math';
  text: string;
  lang?: string;
  raw?: string;
  display?: boolean;
}

// `chatSpans` checks the character before a star by hand, since Safari before 16.4 has no
// lookbehind and the page would not load on iOS 15 (D-052).
const STYLES = [
  ['block', /(`{3,})(?!`)(?:([\w#+-]*)[ \t]*\n)?([\s\S]*?)\n?\1\n?/y],
  ['code', /`([^`\n]+)`/y],
  ['math', /\$\$(?!\$)([\s\S]{1,2000}?)\$\$/y],
  ['bold', /\*\*(?=\S)([\s\S]*?\S)\*\*(?![\w*])/y],
  ['italic', /\*(?=[^\s*])([^*\n]*?\S)\*(?![\w*])/y],
] as const;
const START = /[`*$]/g;
const BOLD_END = /^[\s\S]*\S\*\*(?![\w*])/;

export function chatSpans(text: string): Span[] {
  const out: Span[] = [];
  const boldEnd = BOLD_END.exec(text)?.[0].length ?? 0;
  const mathEnd = text.lastIndexOf('$$');
  let last = 0;
  for (START.lastIndex = 0; START.exec(text); ) {
    const at = START.lastIndex - 1;
    if (text[at] === '*' && /[\w*]/.test(text[at - 1] ?? '')) continue;
    for (const [style, pattern] of STYLES) {
      if (style === 'bold' && at + 5 > boldEnd) continue;
      if (style === 'math' && at + 2 >= mathEnd) continue;
      if (style === 'block' && at > last && text[at - 1] === '`') continue;
      pattern.lastIndex = at;
      const match = pattern.exec(text);
      if (!match) continue;
      if (style === 'math') {
        const tex = match[1]!.trim();
        if (!tex) continue;
        const display =
          match[1]!.includes('\n') ||
          ((at === 0 || text[at - 1] === '\n') && (pattern.lastIndex === text.length || text[pattern.lastIndex] === '\n'));
        if (at > last) out.push({ style: 'plain', text: text.slice(last, at) });
        out.push({ style: 'math', text: tex, raw: match[0], ...(display ? { display: true } : {}) });
        START.lastIndex = last = pattern.lastIndex;
        break;
      }
      if (at > last) out.push({ style: 'plain', text: text.slice(last, at) });
      if (style === 'block') {
        const lang = match[2] || undefined;
        out.push({ style: 'block', text: match[3]!, ...(lang ? { lang } : {}) });
      } else {
        out.push({ style, text: match[1]! });
      }
      START.lastIndex = last = pattern.lastIndex;
      break;
    }
  }
  if (last < text.length) out.push({ style: 'plain', text: text.slice(last) });
  return out;
}

const PICTOGRAPH = /\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣/u;

export function firstEmoji(typed: string): string | null {
  for (const { segment } of new Intl.Segmenter().segment(typed)) if (PICTOGRAPH.test(segment)) return segment;
  return null;
}
