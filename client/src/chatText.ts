/** A piece of a chat message: plain text, or text in one of the few styles chat renders. */
export interface Span {
  style: 'plain' | 'bold' | 'italic' | 'code' | 'block';
  text: string;
}

// The styles, tried in this order where a span may start: a fenced block, whose first line may name
// a language, then code spans, bold and italic. The block takes the line break after it, since it
// shows as a block already. Stars next to letters or digits stay plain, so 2*3*4 is not italic.
// `chatSpans` checks the character before a star by hand, since Safari before 16.4 has no
// lookbehind and the page would not load on iOS 15 (D-052).
const STYLES = [
  ['block', /```(?:[\w+-]*\n)?([\s\S]*?)\n?```\n?/y],
  ['code', /`([^`\n]+)`/y],
  ['bold', /\*\*(?=\S)([\s\S]*?\S)\*\*(?![\w*])/y],
  ['italic', /\*(?=[^\s*])([^*\n]*?\S)\*(?![\w*])/y],
] as const;
const START = /[`*]/g;
// The text up to the last ** that can end bold. Bold is tried only before it: past it, each ** would
// search to the end of the text in vain, and a long message of them would take seconds to show.
const BOLD_END = /^[\s\S]*\S\*\*(?![\w*])/;

/**
 * Splits a chat message into the styles chat shows: a small subset of what docs render, with no
 * headings, lists, tables or images, so a message reads as it was typed. Styles do not nest.
 */
export function chatSpans(text: string): Span[] {
  const out: Span[] = [];
  const boldEnd = BOLD_END.exec(text)?.[0].length ?? 0;
  let last = 0;
  for (START.lastIndex = 0; START.exec(text); ) {
    const at = START.lastIndex - 1;
    if (text[at] === '*' && /[\w*]/.test(text[at - 1] ?? '')) continue;
    for (const [style, pattern] of STYLES) {
      // Its two stars, a character and the two that end it.
      if (style === 'bold' && at + 5 > boldEnd) continue;
      pattern.lastIndex = at;
      const match = pattern.exec(text);
      if (!match) continue;
      if (at > last) out.push({ style: 'plain', text: text.slice(last, at) });
      out.push({ style, text: match[1]! });
      START.lastIndex = last = pattern.lastIndex;
      break;
    }
  }
  if (last < text.length) out.push({ style: 'plain', text: text.slice(last) });
  return out;
}

const PICTOGRAPH = /\p{Extended_Pictographic}|\p{Regional_Indicator}|⃣/u;

/** The first emoji in what the user typed, with its skin tone and joiners, or null if there is none. */
export function firstEmoji(typed: string): string | null {
  for (const { segment } of new Intl.Segmenter().segment(typed)) if (PICTOGRAPH.test(segment)) return segment;
  return null;
}
