export const MAX_CODE_LENGTH = 10_000;

const RUN = /[^!-#%-,./:-@[\]^`{-~]+|([!-#%-,./:-@[\]^`{-~])\1+/g;

// highlight.js reads a run of text without punctuation, or of one repeated mark, in time that grows
// with the square of its length.
export function codeWeight(code: string): number {
  if (code.length > MAX_CODE_LENGTH) return Infinity;
  let squares = 0;
  for (const [run] of code.matchAll(RUN)) squares += run.length ** 2;
  return Math.max(code.length, squares / 400);
}

export const LANGUAGES: Record<string, string> = {
  bash: 'bash',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  'c++': 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hh: 'cpp',
  hpp: 'cpp',
  hxx: 'cpp',
  csharp: 'csharp',
  'c#': 'csharp',
  cs: 'csharp',
  css: 'css',
  docker: 'dockerfile',
  dockerfile: 'dockerfile',
  go: 'go',
  golang: 'go',
  html: 'xml',
  htm: 'xml',
  java: 'java',
  javascript: 'javascript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  json: 'json',
  jsonc: 'json',
  kotlin: 'kotlin',
  kt: 'kotlin',
  kts: 'kotlin',
  make: 'makefile',
  makefile: 'makefile',
  mk: 'makefile',
  markdown: 'markdown',
  md: 'markdown',
  php: 'php',
  py: 'python',
  python: 'python',
  pyw: 'python',
  rb: 'ruby',
  ruby: 'ruby',
  rs: 'rust',
  rust: 'rust',
  sql: 'sql',
  svg: 'xml',
  swift: 'swift',
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  typescript: 'typescript',
  xhtml: 'xml',
  xml: 'xml',
  yaml: 'yaml',
  yml: 'yaml',
};

let highlight: typeof import('./highlightBundle').default | undefined;
let loading: Promise<void> | undefined;

export function resolveLanguage(lang: string | undefined): string | null {
  if (!lang) return null;
  const name = lang.toLowerCase();
  return Object.hasOwn(LANGUAGES, name) ? LANGUAGES[name]! : null;
}

export function languageFromFile(file: string | undefined): string | null {
  if (!file) return null;
  const trimmed = file.trim().replace(/^["']|["']$/g, '');
  const base = trimmed.slice(Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\')) + 1).toLowerCase();
  if (!base) return null;
  if (base === 'dockerfile' || base.startsWith('dockerfile.')) return 'dockerfile';
  if (base === 'makefile' || base === 'gnumakefile') return 'makefile';
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return null;
  return resolveLanguage(base.slice(dot + 1));
}

export function isHighlightLoaded(): boolean {
  return Boolean(highlight);
}

export function loadHighlight(): Promise<void> {
  if (highlight) return Promise.resolve();
  return (loading ??= import('./highlightBundle').then((m) => {
    highlight = m.default;
  }));
}

export function highlightCodeSync(code: string, lang: string): string | null {
  if (!highlight || codeWeight(code) > MAX_CODE_LENGTH) return null;
  const resolved = resolveLanguage(lang);
  if (!resolved) return null;
  try {
    return highlight(code, resolved);
  } catch {
    return null;
  }
}

export interface HighlightToken {
  text: string;
  className: string;
}

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#x27;': "'",
  '&#39;': "'",
};

const unescapeHtml = (s: string) => s.replace(/&(?:amp|lt|gt|quot|#x27|#39);/g, (m) => ENTITIES[m] ?? m);

export function parseHighlightTokens(html: string): HighlightToken[] {
  const out: HighlightToken[] = [];
  const stack: string[] = [];
  let i = 0;
  while (i < html.length) {
    const tagStart = html.indexOf('<', i);
    const textEnd = tagStart < 0 ? html.length : tagStart;
    if (textEnd > i) {
      const text = unescapeHtml(html.slice(i, textEnd));
      const className = stack[stack.length - 1] ?? '';
      if (out.length > 0 && out[out.length - 1]!.className === className) out[out.length - 1]!.text += text;
      else out.push({ text, className });
    }
    if (tagStart < 0) break;
    const tagEnd = html.indexOf('>', tagStart + 1);
    if (tagEnd < 0) break;
    const tag = html.slice(tagStart + 1, tagEnd);
    if (tag.startsWith('/')) {
      stack.pop();
    } else {
      const cls = /class="([^"]*)"/.exec(tag)?.[1] ?? '';
      stack.push(cls);
    }
    i = tagEnd + 1;
  }
  return out;
}

export function highlightTokensSync(code: string, lang: string): HighlightToken[] | null {
  const html = highlightCodeSync(code, lang);
  return html === null ? null : parseHighlightTokens(html);
}
