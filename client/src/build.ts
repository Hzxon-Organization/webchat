import { BUILD_HEADER } from '../../shared/types';
import { fetchWhole } from './fetch';

let current: string | null = null;
let checking = false;
const holds = new Set<() => boolean>();
const saved = new Set<() => boolean>();
let target: () => string = () => '/';
const QUIET_MS = 30_000;

export function noteBuild(response: Response) {
  const build = response.headers.get(BUILD_HEADER);
  if (!build || build === current || checking) return;
  if (current === null && !navigator.serviceWorker?.controller) {
    current = build;
    return;
  }
  checking = true;
  pageChanged()
    .then((changed) => {
      if (changed || current) void navigator.serviceWorker?.getRegistration().then((registration) => registration?.update()).catch(() => undefined);
      if (changed) {
        reloadWhenIdle();
        return;
      }
      current = build;
      checking = false;
    })
    .catch(() => {
      checking = false;
    });
}

const bundleFiles = (html: string) => new Set(html.match(/\/assets\/[\w.-]+/g));

function differs(html: string): boolean {
  const here = bundleFiles(document.head.innerHTML);
  const files = bundleFiles(html);
  return files.size === 0 || [...files].some((file) => !here.has(file));
}

async function pageChanged(): Promise<boolean> {
  const { res, bytes } = await fetchWhole('/', { cache: 'no-store' });
  if (!res.ok) throw new Error(`The page answered ${res.status}.`);
  return differs(new TextDecoder().decode(await bytes));
}

async function dropSamePage() {
  if (typeof caches === 'undefined') return;
  const names = await caches.keys();
  const page = await caches.match('/', { cacheName: names.at(-1) });
  if (page && !differs(await page.text())) await Promise.all(names.map((name) => caches.delete(name)));
}

export function holdReloadWhile(check: () => boolean, onDevice = false): () => void {
  holds.add(check);
  if (onDevice) saved.add(check);
  return () => {
    holds.delete(check);
    saved.delete(check);
  };
}

export const pageHolds = () => [...holds].some((check) => !saved.has(check) && check());

export function setReloadTarget(where: () => string): () => void {
  target = where;
  return () => {
    target = () => '/';
  };
}

const ACTIVITY = ['keydown', 'pointerdown', 'wheel', 'touchstart'] as const;

function reloadWhenIdle() {
  let lastActive = Date.now();
  const onActivity = () => {
    lastActive = Date.now();
  };
  const tryReload = () => {
    if ([...holds].some((check) => check())) return;
    if (document.visibilityState !== 'hidden' && Date.now() - lastActive < QUIET_MS) return;
    document.removeEventListener('visibilitychange', tryReload);
    for (const type of ACTIVITY) window.removeEventListener(type, onActivity, true);
    clearInterval(timer);
    void dropSamePage()
      .catch(() => undefined)
      .then(() => {
        const address = target();
        location.replace(address);
        // A browser takes an address that differs only after the # as a jump inside the page, and loads nothing.
        if (address.startsWith('/#')) location.reload();
      });
  };
  for (const type of ACTIVITY) window.addEventListener(type, onActivity, { capture: true, passive: true });
  const timer = setInterval(tryReload, 5000);
  document.addEventListener('visibilitychange', tryReload);
  tryReload();
}
