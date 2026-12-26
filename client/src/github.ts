import { describeGithubEvent } from '../../shared/github';
import type { GithubDTO, GithubEventDTO } from '../../shared/types';
import { sound } from './alerts';
import { api, ApiError } from './api';
import { attention } from './attention';
import { showLocalNotification } from './push';
import { actions, rememberedProject, store } from './store';

let running = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let inFlight: Promise<void> | null = null;
let loadedAt = 0;
let lastEventId: number | null = null;
let pushActiveHere: () => boolean = () => false;

const interval = () => (document.visibilityState === 'visible' ? 60_000 : 180_000);

function schedule(delay: number) {
  clearTimeout(timer);
  if (running) timer = setTimeout(() => void refreshGithub(), delay);
}

export function refreshGithub(manual = false): Promise<void> {
  if (!running) return Promise.resolve();
  inFlight ??= (async () => {
    let next = interval();
    try {
      const github = await api.github(manual);
      if (!running) return;
      loadedAt = Date.now();
      actions.setGithub(github);
      announce(github);
      if (!github.account || github.reconnect) next = 0;
      else if (!github.pulls && !github.error) next = 3000;
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) console.warn('Could not load pull requests', error);
    } finally {
      inFlight = null;
      if (next > 0) schedule(next);
    }
  })();
  return inFlight;
}

function announce(github: GithubDTO) {
  const newest = github.events[0]?.id ?? 0;
  const previous = lastEventId;
  lastEventId = Math.max(previous ?? 0, newest);
  if (previous === null || !github.account?.notify) return;
  for (const event of github.events.filter((e) => e.id > previous).reverse()) alertAbout(event);
}

function alertAbout(event: GithubEventDTO) {
  const { title, body } = describeGithubEvent(event);
  if (attention.isAttentive()) {
    sound.message();
    actions.addToast({ conversationId: null, url: event.url, title, body, preview: true });
  } else if (!pushActiveHere()) {
    void showLocalNotification(title, body, `github-${event.repo}#${event.number}`, false, { url: event.url });
  }
}

const RETURN_TOASTS: Record<string, { title: string; body: string }> = {
  connected: { title: 'GitHub connected', body: 'Your pull requests are loading.' },
  denied: { title: 'GitHub not connected', body: 'The sign-in on GitHub was cancelled.' },
  error: { title: 'GitHub not connected', body: 'Something went wrong. Try again in a moment.' },
  'repos-denied': { title: 'No repository linked', body: 'The sign-in on GitHub was cancelled.' },
  'repos-error': { title: 'No repository linked', body: 'Something went wrong on GitHub. Try again in a moment.' },
};

function handleReturn() {
  const query = new URLSearchParams(location.search);
  const result = query.get('github');
  if (result === null) return;
  history.replaceState(null, '', '/');
  const projectId = Number(query.get('project')) || rememberedProject() || 0;
  if (store.get().projects[projectId]) {
    if (result.startsWith('repos')) actions.setReposFor(projectId, result === 'repos-left-out');
    else actions.setGithubOpen(projectId);
  }
  if (Object.hasOwn(RETURN_TOASTS, result)) actions.addToast({ conversationId: null, ...RETURN_TOASTS[result]! });
}

export function startGithub(isPushActiveHere: () => boolean): () => void {
  running = true;
  lastEventId = null;
  loadedAt = 0;
  pushActiveHere = isPushActiveHere;
  handleReturn();
  void refreshGithub();

  const onVisible = () => {
    const github = store.get().github;
    if (document.visibilityState === 'visible' && github?.account && Date.now() - loadedAt > 60_000) void refreshGithub();
  };
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    running = false;
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', onVisible);
  };
}

export function connectGithub() {
  location.assign('/api/github/connect');
}

export async function disconnectGithub() {
  actions.setGithub(await api.disconnectGithub());
}

export async function setGithubNotify(notify: boolean) {
  actions.setGithub(await api.setGithubNotify(notify));
}
