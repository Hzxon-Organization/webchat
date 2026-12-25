import { useEffect, useId, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ownAgents } from '../agents';
import { appearance, OPTIONS, setAppearance, subscribeAppearance, type Appearance } from '../appearance';
import { deleteAccount, signOut } from '../chat';
import { lazily } from '../lazily';
import { actions, useAppState } from '../store';
import { CodeBlock } from '../ui/CodeBlock';
import { Dialog } from '../ui/Dialog';
import a11y from '../ui/Hidden.module.css';
import { IconButton } from '../ui/IconButton';
import { MetadataList, MetadataListItem } from '../ui/MetadataList';
import { Select } from '../ui/Select';
import { Switch } from '../ui/Switch';
import { confirmAction } from './ConfirmHost';
import { MoonIcon, ResetIcon, SunIcon } from './icons';
import { NotificationSettings } from './NotificationSettings';
import dialogs from './Dialogs.module.css';
import styles from './SettingsDialog.module.css';

export type SettingsSection = 'appearance' | 'notifications' | 'desktop' | 'account';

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
  const hasKeepAwake = Boolean(window.webchatDesktop?.getKeepAwake && window.webchatDesktop?.setKeepAwake);
  const sections: [SettingsSection, string][] = hasKeepAwake
    ? [
        ['appearance', 'Appearance'],
        ['notifications', 'Notifications'],
        ['desktop', 'Desktop app'],
        ['account', 'Account'],
      ]
    : SECTIONS;
  return (
    <>
      <Dialog title="Settings" onClose={onClose} width={860} maxHeight="min(800px, 90dvh)" phoneFullscreen flush>
        <div className={styles.frame}>
          <nav className={styles.nav} aria-label="Settings">
            {sections.map(([id, label]) => (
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
            {{ appearance: <AppearanceSettings />, notifications: <NotificationSettings />, desktop: <DesktopSettings />, account: <AccountSettings /> }[section]}
          </div>
        </div>
      </Dialog>
      {other === 'agents' && <AgentSetup onClose={() => setOther(null)} />}
      {other === 'github' && <PullAlertsDialog onClose={() => setOther(null)} />}
    </>
  );
}

const SAMPLE = `  function greet(user: User) {
-   return 'Hi ' + user.name;
+   return \`Hi \${user.name}, you have \${user.unread} unread messages in \${user.chats} chats\`;
  }`;

const title = (id: string) => id[0].toUpperCase() + id.slice(1);
const px = (value: string) => (value === 'default' ? 'Default' : `${value} px`);

const pick =
  <K extends keyof Appearance>(key: K) =>
  (value: string) =>
    setAppearance(key, value as Appearance[K]);

const choose = (key: keyof Appearance, label: string, format = title, ids: readonly string[] = OPTIONS[key]) => (
  <Select
    label={label}
    isLabelHidden
    size="sm"
    options={ids.map((value) => ({ value, label: format(value) }))}
    value={appearance()[key]}
    onChange={pick(key)}
  />
);

function Setting(props: { label: string; description: string; reset?: (keyof Appearance)[]; children: ReactNode }) {
  const changed = props.reset?.filter((key) => appearance()[key] !== OPTIONS[key][0]) ?? [];
  return (
    <div className={styles.setting}>
      <div className={styles.text}>
        <span className={styles.label}>
          {props.label}
          {changed.length > 0 && (
            <IconButton
              variant="ghost"
              size="sm"
              label={`Reset ${props.label.toLowerCase()}`}
              icon={<ResetIcon width={14} height={14} />}
              onClick={() => changed.forEach((key) => setAppearance(key, OPTIONS[key][0]))}
            />
          )}
        </span>
        <span className={styles.description}>{props.description}</span>
      </div>
      {props.children}
    </div>
  );
}

const Preview = ({ theme, accent }: { theme: 'light' | 'dark'; accent: string }) => (
  <span className={styles.preview} data-theme={theme} data-accent={accent}>
    <i className={styles.side} />
    <i className={styles.out} />
    <i className={styles.in} />
    <i className={styles.in} />
    <i className={styles.box} />
  </span>
);

function AppearanceSettings() {
  const look = useSyncExternalStore(subscribeAppearance, appearance);
  const name = useId();
  return (
    <>
      <section className={styles.group}>
        <h3 className={dialogs.heading}>Color scheme</h3>
        <div role="radiogroup" aria-label="Color scheme" className={styles.cards}>
          {OPTIONS.theme.map((id) => (
            <label key={id} className={styles.card}>
              <input
                type="radio"
                className={a11y.hidden}
                name={`${name}-theme`}
                checked={look.theme === id}
                onChange={() => setAppearance('theme', id)}
              />
              <span className={styles.scheme}>
                {id !== 'dark' && <Preview theme="light" accent={look.accent} />}
                {id !== 'light' && <Preview theme="dark" accent={look.accent} />}
              </span>
              {title(id)}
            </label>
          ))}
        </div>
      </section>
      <section className={styles.group}>
        <h3 className={dialogs.heading}>Themes</h3>
        <div role="radiogroup" aria-label="Theme" className={`${styles.cards} ${styles.themes}`}>
          {OPTIONS.accent.map((id) => (
            <label key={id} className={styles.card}>
              <input
                type="radio"
                className={a11y.hidden}
                name={`${name}-accent`}
                checked={look.accent === id}
                onChange={() => setAppearance('accent', id)}
              />
              <span className={styles.orbs}>
                <span className={styles.orb} data-theme="light" data-accent={id}>
                  <SunIcon width={10} height={10} />
                </span>
                <span className={styles.orb} data-theme="dark" data-accent={id}>
                  <MoonIcon width={10} height={10} />
                </span>
              </span>
              {title(id)}
            </label>
          ))}
        </div>
      </section>
      <section className={styles.group}>
        <h3 className={dialogs.heading}>Interface</h3>
        <div className={styles.list}>
          <Setting label="Contrast" description="Strengthens lines, borders and secondary text." reset={['contrast']}>
            <span className={styles.controls}>
              <output className={styles.value}>{look.contrast}%</output>
              <input
                type="range"
                className={styles.range}
                aria-label="Contrast"
                min={100}
                max={200}
                step={10}
                value={look.contrast}
                onChange={(e) => pick('contrast')(e.target.value)}
              />
            </span>
          </Setting>
          <Setting label="Chat width" description="How wide messages and the message box grow on large screens.">
            <span className={styles.controls}>{choose('chatWidth', 'Chat width')}</span>
          </Setting>
          <Setting label="Density" description="Compact fits more chats and messages on the screen.">
            <span className={styles.controls}>{choose('density', 'Density')}</span>
          </Setting>
          <Switch
            label="Reduce motion"
            description="Turns off animations, even when your device allows them."
            value={look.motion === 'reduce'}
            onChange={(on) => setAppearance('motion', on ? 'reduce' : 'system')}
          />
        </div>
      </section>
      <section className={styles.group}>
        <h3 className={dialogs.heading}>Typography</h3>
        <div className={styles.list}>
          <Setting label="Interface font" description="Everything outside code blocks." reset={['font', 'textSize']}>
            <span className={styles.controls}>
              {choose('font', 'Interface font')}
              {choose('textSize', 'Interface text size', px, [...OPTIONS.textSize].sort())}
            </span>
          </Setting>
          <Setting label="Agent text size" description="The coding agent conversation pane." reset={['agentSize']}>
            <span className={styles.controls}>{choose('agentSize', 'Agent text size', px)}</span>
          </Setting>
          <Setting label="Code font" description="Code blocks, diffs and file previews." reset={['codeFont', 'codeSize']}>
            <span className={styles.controls}>
              {choose('codeFont', 'Code font')}
              {choose('codeSize', 'Code text size', px)}
            </span>
            <div className={styles.sample}>
              <CodeBlock code={SAMPLE} title="greet.ts" isDiff hasCopyButton={false} />
            </div>
          </Setting>
          <Switch
            label="Word wrap"
            description="Wraps long lines in code blocks, diffs and file previews."
            value={look.codeWrap === 'on'}
            onChange={(on) => setAppearance('codeWrap', on ? 'on' : 'off')}
          />
        </div>
      </section>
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

function DesktopSettings() {
  const [awake, setAwake] = useState<boolean | null>(null);

  useEffect(() => {
    let live = true;
    void window.webchatDesktop?.getKeepAwake?.().then((on) => {
      if (live) setAwake(on);
    });
    return () => {
      live = false;
    };
  }, []);

  function toggle(on: boolean) {
    setAwake(on);
    void window.webchatDesktop?.setKeepAwake?.(on).then(setAwake);
  }

  return (
    <section className={styles.group}>
      <h3 className={dialogs.heading}>Power</h3>
      <div className={styles.list}>
        <Switch
          label="Keep computer awake"
          description="Prevents sleep while your coding agent works. The screen can still turn off, and closing a laptop’s lid can still put it to sleep."
          value={awake ?? true}
          disabled={awake === null}
          onChange={toggle}
        />
      </div>
    </section>
  );
}
