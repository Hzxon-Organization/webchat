import { useSyncExternalStore } from 'react';
import { threadTitle, useAgentThreads } from '../agents';
import { chatTitle, useAppState, type State } from '../store';
import { IconButton } from '../ui/IconButton';
import { BackIcon, PanelLeftIcon } from './icons';
import styles from './TitleBar.module.css';

/** The open view's name, as its own header shows it. */
const viewTitle = (s: State, session?: string) => {
  const active = s.activeId === null ? undefined : s.conversations[s.activeId];
  if (s.githubOpen !== null) return `${s.projects[s.githubOpen]?.name ?? 'Team'} · Pull requests`;
  if (s.agentsOpen) return session ?? 'Coding agents';
  if (s.docOpen !== null) return s.docs[s.docOpen]?.name ?? 'WebChat';
  if (s.boardOpen !== null) return `${s.projects[s.boardOpen]?.name ?? 'Team'} · Board`;
  if (active) return active.type === 'channel' ? `#${active.title ?? 'channel'}` : chatTitle(active);
  return 'WebChat';
};

// Back and Forward walk the hash history that ChatLayout's followHash writes.
const onHistory = (change: () => void) => {
  navigation.addEventListener('currententrychange', change);
  return () => navigation.removeEventListener('currententrychange', change);
};

/**
 * The desktop app's title bar on macOS, where the window has none of its own and its traffic lights
 * sit over this bar's left end. The bar drags the window; its buttons do not.
 */
export function TitleBar({ onToggleSide }: { onToggleSide: () => void }) {
  const { threads } = useAgentThreads();
  const root = useAppState((s) => s.agentThread);
  const open = threads.find((t) => t.root === root);
  const title = useAppState((s) => viewTitle(s, open && threadTitle(open)));
  const canBack = useSyncExternalStore(onHistory, () => navigation.canGoBack);
  const canForward = useSyncExternalStore(onHistory, () => navigation.canGoForward);
  return (
    <header className={styles.bar}>
      <IconButton variant="ghost" size="sm" icon={<PanelLeftIcon width={16} height={16} />} label="Toggle sidebar" onClick={onToggleSide} />
      <IconButton variant="ghost" size="sm" icon={<BackIcon />} label="Back" disabled={!canBack} onClick={() => history.back()} />
      <IconButton variant="ghost" size="sm" icon={<BackIcon className={styles.forward} />} label="Forward" disabled={!canForward} onClick={() => history.forward()} />
      <span className={styles.title}>{title}</span>
    </header>
  );
}
