export const OPTIONS = {
  theme: ['system', 'light', 'dark'],
  accent: ['orange', 'rose', 'violet', 'blue', 'graphite'],
  contrast: Array.from({ length: 11 }, (_, i) => String(100 + i * 10)),
  chatWidth: ['comfortable', 'wide', 'full'],
  density: ['comfortable', 'compact'],
  motion: ['system', 'reduce'],
  font: ['system', 'rounded', 'serif', 'mono'],
  textSize: ['14', '12', '13', '15', '16', '17', '18'],
  agentSize: ['default', '12', '13', '14', '15', '16', '17', '18'],
  codeFont: ['system', 'menlo', 'consolas', 'courier'],
  codeSize: ['default', '11', '12', '13', '14', '15', '16'],
  codeWrap: ['off', 'on'],
} as const;

type Options = typeof OPTIONS;
export type Appearance = { -readonly [K in keyof Options]: Options[K][number] };

const systemDark = matchMedia('(prefers-color-scheme: dark)');
const listeners = new Set<() => void>();

function remembered<K extends keyof Options>(key: K): Appearance[K] {
  const options: readonly string[] = OPTIONS[key];
  try {
    const value = localStorage.getItem(`webchat.${key}`);
    if (value && options.includes(value)) return value as Appearance[K];
  } catch {
  }
  return options[0] as Appearance[K];
}

let current = Object.fromEntries(Object.keys(OPTIONS).map((key) => [key, remembered(key as keyof Options)])) as Appearance;

export const appearance = () => current;

export const reducedMotion = () => current.motion === 'reduce' || matchMedia('(prefers-reduced-motion: reduce)').matches;

export function subscribeAppearance(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function apply() {
  const root = document.documentElement;
  const theme = current.theme === 'system' ? (systemDark.matches ? 'dark' : 'light') : current.theme;
  Object.assign(root.dataset, { ...current, theme });
  root.style.setProperty('--text-size', current.textSize);
  root.style.setProperty('--contrast', `${+current.contrast - 100}%`);
  if (current.agentSize === 'default') root.style.removeProperty('--agent-size');
  else root.style.setProperty('--agent-size', `${current.agentSize}px`);
  if (current.codeSize === 'default') root.style.removeProperty('--code-size');
  else root.style.setProperty('--code-size', `${current.codeSize}px`);
  for (const listener of listeners) listener();
}

export function setAppearance<K extends keyof Options>(key: K, value: Appearance[K]) {
  current = { ...current, [key]: value };
  try {
    if (value === OPTIONS[key][0]) localStorage.removeItem(`webchat.${key}`);
    else localStorage.setItem(`webchat.${key}`, value);
  } catch {
  }
  apply();
}

systemDark.addEventListener('change', apply);
apply();
