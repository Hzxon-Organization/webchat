import { useId, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ownAgents } from '../agents';
import { appearance, OPTIONS, setAppearance, subscribeAppearance, type Appearance } from '../appearance';
import { deleteAccount, signOut } from '../chat';
import { lazily } from '../lazily';
import { actions, useAppState } from '../store';
import { Dialog } from '../ui/Dialog';
import a11y from '../ui/Hidden.module.css';
import { MetadataList, MetadataListItem } from '../ui/MetadataList';
import { SegmentedControl, SegmentedControlItem } from '../ui/SegmentedControl';
import { Switch } from '../ui/Switch';
import { confirmAction } from './ConfirmHost';
import { NotificationSettings } from './NotificationSettings';
import dialogs from './Dialogs.module.css';
import styles from './SettingsDialog.module.css';

export type SettingsSection = 'appearance' | 'notifications' | 'account';

const SECTIONS: [SettingsSection, string][] = [
  ['appearance', 'Appearance'],
  ['notifications', 'Notifications'],
  ['account', 'Account'],
];

const DELETE_WARNING =
  'You leave every team and group, your direct chats are deleted for both people, and your username is freed.';

const AgentSetup = lazily(() => import('./AgentSetup').then((m) => m.AgentSetup));
const PullAlertsDialog = lazily(() => import('./GithubView').then((m) => m.PullAlertsDialog));

export function SettingsDialog({ section: first, onClose }: { section: SettingsSection; onClose: () => void }) {
  const [section, setSection] = useState(first);
  const [other, setOther] = useState<'agents' | 'github' | null>(null);
  const hasAgents = useAppState((s) => ownAgents(s.users, s.me?.id).length > 0);
  const hasGithub = useAppState((s) => !!s.github?.account);
  return (
    <>
      <Dialog title="Settings" onClose={onClose} width={760} phoneFullscreen flush>
        <div className={styles.frame}>
          <nav className={styles.nav} aria-label="Settings">
            {SECTIONS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={styles.tab}
                aria-current={section === id || undefined}
                onClick={() => setSection(id)}
              >
                {label}
              </button>
            ))}
            {(hasAgents || hasGithub) && (
              <div className={styles.others}>
                {hasAgents && (
                  <button type="button" className={styles.tab} onClick={() => setOther('agents')}>
                    Agent settings
                  </button>
                )}
                {hasGithub && (
                  <button type="button" className={styles.tab} onClick={() => setOther('github')}>
                    Pull request alerts
                  </button>
                )}
              </div>
            )}
          </nav>
          <div className={styles.pane}>
            {{ appearance: <AppearanceSettings />, notifications: <NotificationSettings />, account: <AccountSettings /> }[section]}
          </div>
        </div>
      </Dialog>
      {other === 'agents' && <AgentSetup onClose={() => setOther(null)} />}
      {other === 'github' && <PullAlertsDialog onClose={() => setOther(null)} />}
    </>
  );
}

function Setting({ label, description, children }: { label: string; description: string; children: ReactNode }) {
  return (
    <div className={styles.setting}>
      <div className={styles.text}>
        <span className={styles.label}>{label}</span>
        <span className={styles.description}>{description}</span>
      </div>
      {children}
    </div>
  );
}

const pick =
  <K extends keyof Appearance>(key: K) =>
  (value: string) =>
    setAppearance(key, value as Appearance[K]);

function AppearanceSettings() {
  const look = useSyncExternalStore(subscribeAppearance, appearance);
  const accentName = useId();
  return (
    <>
      <Setting label="Theme" description="System follows your device’s light or dark mode.">
        <SegmentedControl label="Theme" value={look.theme} onChange={pick('theme')}>
          <SegmentedControlItem value="system" label="System" />
          <SegmentedControlItem value="light" label="Light" />
          <SegmentedControlItem value="dark" label="Dark" />
        </SegmentedControl>
      </Setting>
      <Setting label="Accent" description="Colors buttons, links, badges and your own messages.">
        <div role="radiogroup" aria-label="Accent" className={styles.swatches}>
          {OPTIONS.accent.map((id) => {
            const name = id[0].toUpperCase() + id.slice(1);
            return (
              <label key={id} className={styles.swatch} data-accent={id} title={name}>
                <input
                  type="radio"
                  className={a11y.hidden}
                  name={accentName}
                  aria-label={name}
                  checked={look.accent === id}
                  onChange={() => setAppearance('accent', id)}
                />
                <span className={styles.dot} />
              </label>
            );
          })}
        </div>
      </Setting>
      <Setting label="Text size" description="Scales all text in WebChat.">
        <SegmentedControl label="Text size" value={look.textSize} onChange={pick('textSize')}>
          <SegmentedControlItem value="small" label="Small" />
          <SegmentedControlItem value="default" label="Default" />
          <SegmentedControlItem value="large" label="Large" />
        </SegmentedControl>
      </Setting>
      <Setting label="Density" description="Compact fits more chats and messages on the screen.">
        <SegmentedControl label="Density" value={look.density} onChange={pick('density')}>
          <SegmentedControlItem value="comfortable" label="Comfortable" />
          <SegmentedControlItem value="compact" label="Compact" />
        </SegmentedControl>
      </Setting>
      <Switch
        label="Reduce motion"
        description="Turns off animations, even when your device allows them."
        value={look.motion === 'reduce'}
        onChange={(on) => setAppearance('motion', on ? 'reduce' : 'system')}
      />
      <p className={dialogs.note}>Appearance is saved on this device only.</p>
    </>
  );
}

function AccountSettings() {
  const me = useAppState((s) => s.me);
  if (!me) return null;

  async function remove() {
    if (
      !(await confirmAction({
        title: 'Delete your account?',
        body: `${DELETE_WARNING} This cannot be undone.`,
        confirmLabel: 'Delete account',
      }))
    )
      return;
    try {
      await deleteAccount();
    } catch (err) {
      actions.addToast({ conversationId: null, title: 'Delete account', body: (err as Error).message });
    }
  }

  return (
    <>
      <MetadataList>
        <MetadataListItem label="Name">{me.displayName}</MetadataListItem>
        <MetadataListItem label="Username">@{me.username}</MetadataListItem>
      </MetadataList>
      <div className={dialogs.actions}>
        <button type="button" className="btn btn-secondary" onClick={() => void signOut()}>
          Sign out
        </button>
      </div>
      <hr className={dialogs.divider} />
      <section className={dialogs.section}>
        <h3 className={dialogs.heading}>Delete account</h3>
        <p className={dialogs.note}>{DELETE_WARNING}</p>
        <div className={dialogs.actions}>
          <button type="button" className="btn btn-danger" onClick={() => void remove()}>
            Delete account
          </button>
        </div>
      </section>
    </>
  );
}
