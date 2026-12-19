import { useEffect, useMemo, useState } from 'react';
import { newPairingCode } from '../../../shared/e2ee';
import {
  AGENT_RELEASES,
  LIMITS,
  PAIRING_TTL_MS,
  type MessageDTO,
  type PairingPick,
  type PublicKeysDTO,
  type UserDTO,
} from '../../../shared/types';
import { ownAgents } from '../agents';
import { api, ApiError } from '../api';
import { holdReloadWhile } from '../build';
import { connectAgent, pairingKeys, removeAgent, replaceAgent } from '../chat';
import { store, useAppState } from '../store';
import { Banner } from '../ui/Banner';
import { CodeBlock } from '../ui/CodeBlock';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { CheckItem, List, ListItem } from '../ui/List';
import { HarnessLogo } from './HarnessPicker';
import { presenceText } from './format';
import { confirmAction } from './ConfirmHost';
import styles from './Agents.module.css';

declare global {
  interface Window {
    webchatDesktop?: {
      pair(text: string): Promise<{ ok: boolean; text: string }>;
      deliver?(message: MessageDTO): Promise<void>;
      onAgent?(listener: (method: string, params: unknown) => void): void;
      pickFolder?(): Promise<{ ok: boolean; text: string; folder?: string }>;
      onShown?(listener: (shown: boolean) => void): void;
      titleBar?: boolean;
      shown?: boolean;
      kept?: string;
      onLeave?(listener: () => void): void;
      mayGo?(): void;
      keep?(state: string): void;
    };
  }
}
const desktop = window.webchatDesktop;
const STEPS = [desktop ? 'Pair' : 'Install', 'Approve', 'Done'];

const installLine = (release: string, pasted: string) =>
  `curl -fsSL ${AGENT_RELEASES}/v${release}/install.sh | sh -s -- '${pasted}'`;

export function AgentDialog({ onClose }: { onClose: () => void }) {
  const projects = useAppState((s) => s.projects);
  const users = useAppState((s) => s.users);
  const meId = useAppState((s) => s.me?.id);
  const meName = useAppState((s) => s.me?.displayName);
  const mine = useMemo(() => ownAgents(users, meId), [users, meId]);
  const [code] = useState(newPairingCode);
  const [keys, setKeys] = useState<PublicKeysDTO | null>(null);
  const [picks, setPicks] = useState<PairingPick[]>([]);
  const [replaces, setReplaces] = useState<UserDTO>();
  const [name, setName] = useState(() => (meName ? `${meName}’s agent` : 'My agent').slice(0, LIMITS.displayNameLength));
  const [picked, setPicked] = useState<Set<number>>(() => new Set());
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ id: number; name: string; projects: string }>();
  const [note, setNote] = useState('');
  const [release, setRelease] = useState('');
  const [handed, setHanded] = useState<{ ok: boolean; text: string }>();
  const sorted = useMemo(() => Object.values(projects).sort((a, b) => a.name.localeCompare(b.name)), [projects]);

  useEffect(() => {
    void api.config().then(
      ({ release: found }) => setRelease(found),
      () => undefined,
    );
  }, []);

  useEffect(() => holdReloadWhile(() => true), []);

  useEffect(() => {
    const until = Date.now() + PAIRING_TTL_MS;
    let live = true;
    let failed = false;
    let timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      try {
        const found = await pairingKeys(code);
        if (!live) return;
        if (failed) setError('');
        failed = false;
        if (found) {
          setKeys(found.keys);
          setPicks(found.picks);
          if (found.replaces) {
            const old = found.replaces;
            setReplaces(old);
            setName(old.displayName);
            setPicked(new Set(Object.values(store.get().projects).filter((p) => p.memberIds.includes(old.id)).map((p) => p.id)));
          }
          return;
        }
      } catch (err) {
        if (!live) return;
        if (!(err instanceof ApiError)) {
          setError((err as Error).message);
          return;
        }
        failed = true;
        setError(`${err.message} Still trying.`);
      }
      if (Date.now() > until) setError('The code lapsed. Close this window and open it again for a new one.');
      else timer = setTimeout(() => void look(), 2000);
    };
    void look();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [code]);

  function toggle(id: number) {
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function remove(agent: UserDTO) {
    const yes = await confirmAction({
      title: `Remove ${agent.displayName}?`,
      body: 'It leaves every team, and its sessions stop taking cards. This cannot be undone.',
      confirmLabel: 'Remove',
    });
    if (!yes) return;
    setBusy(true);
    setError('');
    try {
      await removeAgent(agent);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function hand() {
    setBusy(true);
    setError('');
    try {
      const said = await desktop!.pair(`${location.origin}#${code}`);
      setHanded(said);
      setNote(said.text);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    setBusy(true);
    setError('');
    try {
      const agent = await connectAgent(code, keys!, name.trim(), [...picked]);
      if (replaces) {
        void replaceAgent(replaces, agent.id).catch((err: Error) =>
          setError(`Couldn’t remove ${replaces.displayName}: ${err.message} If it still shows under Your agents, remove it there.`),
        );
      }
      const joined = sorted.filter((p) => picked.has(p.id)).map((p) => p.name);
      setDone({ id: agent.id, name: agent.displayName, projects: joined.join(', ') || 'No team yet' });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const step = done ? 2 : keys ? 1 : 0;
  const starting = done !== undefined && users[done.id]?.lastSeen == null;
  return (
    <Dialog
      title="Connect agent"
      onClose={onClose}
      width={640}
      maxHeight="min(780px, 90dvh)"
      className={styles.pinned}
      phoneFullscreen
      flush
      footer={
        step > 0 &&
        (step === 1 ? (
          <>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" form="connect-approve" className="btn btn-primary" disabled={busy || !name.trim()}>
              Approve
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Start a chat
          </button>
        ))
      }
    >
      {/* Where the owner is; the agent's answer moves it on. */}
      <ol className="connect-steps" aria-label="Steps">
        {STEPS.map((label, i) => (
          <li key={label} className={i < step ? 'is-done' : i === step ? 'is-on' : undefined} aria-current={i === step ? 'step' : undefined}>
            <span className="connect-step-n">{i < step ? '✓' : i + 1}</span>
            {label}
          </li>
        ))}
      </ol>
      <div className="connect-body">
        {done ? (
          <>
            <h3 className="connect-h is-title">{done.name} {starting ? 'is starting…' : 'connected'}</h3>
            <dl className="connect-summary" aria-label="What was set up">
              <dt>Name</dt>
              <dd>{done.name}</dd>
              {picks.length > 0 && (
                <>
                  <dt>Harnesses</dt>
                  <dd>
                    {picks.map((p) => (
                      <span key={p.name} className="connect-harness">
                        <HarnessLogo name={p.name} size={16} />
                        {p.name}
                        {p.signedIn === false && <span className="is-warn">Sign in on the machine to use it</span>}
                      </span>
                    ))}
                  </dd>
                </>
              )}
              <dt>Teams</dt>
              <dd>{done.projects}</dd>
            </dl>
          </>
        ) : !keys ? (
          <>
            {desktop && !handed && (
              <>
                <h3 className="connect-h">Pair the agent in this app</h3>
                <p className={styles.muted}>The app hands your agent the code, so there is nothing to copy. Then you approve it here.</p>
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void hand()}>
                  Pair this machine
                </button>
              </>
            )}
            {release && (!desktop || handed?.ok === false) && (
              <>
                <h3 className="connect-h">Run this line in a terminal on your machine</h3>
                {/* Long lines wrap, so the dialog never scrolls sideways. */}
                <CodeBlock
                  code={installLine(release, `${location.origin}#${code}`)}
                  isWrapped
                  onCopy={() => setNote('Copied.')}
                  onCopyError={() => setNote('Select the text, then copy it.')}
                />
                <p className={styles.muted}>
                  It installs the agent for your account, with no password, and keeps it running whenever you are logged
                  in. It needs a Mac or Linux. If setup once asked for your administrator password, run webchat-agent
                  uninstall first.
                  {/windows/i.test(navigator.userAgent) && ' On Windows, open Ubuntu on WSL2 and run it there.'}
                </p>
              </>
            )}
            {/* In the app, the agent waits only once the owner pairs it. */}
            {!error && (!desktop || handed) && (
              <div className="connect-wait" role="status">
                <strong>{note || 'Waiting for your agent…'}</strong>
                <span>The {desktop ? 'code' : 'install line'} expires in {Math.round(PAIRING_TTL_MS / 60_000)} minutes</span>
              </div>
            )}
            {mine.length > 0 && (
              <List header="Your agents" isFlush>
                {mine.map((agent) => (
                  <ListItem
                    key={agent.id}
                    label={agent.displayName}
                    description={presenceText(agent)}
                    endContent={
                      <button
                        type="button"
                        className="btn btn-ghost sm"
                        aria-label={`Remove ${agent.displayName}`}
                        onClick={() => void remove(agent)}
                        disabled={busy}
                      >
                        Remove
                      </button>
                    }
                  />
                ))}
              </List>
            )}
            {mine.length > 1 && (
              <p className={styles.muted}>
                Pairing a machine again replaces its agent. An agent that stopped answering may be left from an earlier
                pairing: remove it here.
              </p>
            )}
          </>
        ) : (
          <form
            id="connect-approve"
            className="connect-form"
            onSubmit={(e) => {
              e.preventDefault();
              void approve();
            }}
          >
            <p className={styles.text}>Your agent sent the code. Name it, and pick any teams it joins: it reads their channels.</p>
            {replaces && (
              <Banner
                status="warning"
                title={`This machine was ${replaces.displayName}. Approving replaces it.`}
                description={`Once this agent starts, ${replaces.displayName} leaves its teams and your conversations with it are deleted. This cannot be undone.`}
              />
            )}
            {/* Display only: Unlink in Agent settings takes one back. */}
            {picks.length > 0 && (
              <List header="Harnesses it links, and runs your questions and cards with" isFlush>
                {picks.map((p) => (
                  <ListItem
                    key={p.name}
                    startContent={<HarnessLogo name={p.name} />}
                    label={p.name}
                    description={
                      [p.version, p.signedIn !== undefined && (p.signedIn ? 'signed in' : 'not signed in')]
                        .filter(Boolean)
                        .join(', ') || 'not installed yet'
                    }
                  />
                ))}
              </List>
            )}
            <Field
              label="Name"
              description="Your team sees this name in teams and on cards it runs."
              value={name}
              onChange={(v) => setName(v.slice(0, LIMITS.displayNameLength))}
            />
            <List header="Teams it joins" isFlush>
              {sorted.map((project) => (
                <CheckItem
                  key={project.id}
                  label={project.name}
                  checked={picked.has(project.id)}
                  onChange={() => toggle(project.id)}
                />
              ))}
            </List>
          </form>
        )}
        {error && <Banner status="error" title={error} />}
      </div>
    </Dialog>
  );
}
