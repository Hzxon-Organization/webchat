import type katexType from 'katex';

export const MAX_MATH_LENGTH = 2_000;
const COPIES = /\\(?:[egx]?def|(?:re)?newcommand|providecommand|[a-zA-Z]*@)/;

let katex: typeof katexType | undefined;
let loading: Promise<void> | undefined;

export function isMathLoaded(): boolean {
  return Boolean(katex);
}

export function loadMath(): Promise<void> {
  if (katex) return Promise.resolve();
  return (loading ??= import('katex').then((m) => {
    katex = m.default;
  }));
}

export function renderMathSync(tex: string, displayMode: boolean): string | null {
  if (!katex || !tex.trim() || tex.length > MAX_MATH_LENGTH || COPIES.test(tex)) return null;
  try {
    return katex.renderToString(tex, {
      displayMode,
      output: 'mathml',
      throwOnError: true,
      trust: false,
      strict: 'ignore',
      maxSize: 500,
      maxExpand: 100,
    });
  } catch {
    return null;
  }
}
