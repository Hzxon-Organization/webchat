// New project (R-088): a name, the machine, and folders on it, the first one main. Each folder joins
// when picked, at once in the app or approved for another machine; Create only names and groups
// folders the agent already holds, in a signed message (D-193).
import { useEffect, useState } from 'react';
import { LIMITS, projectRefused, type UserDTO } from '../../../shared/types';
import { appAgentId, folderName, projectsOf, useAgentChats, type Workspace } from '../agents';
import { makeProject, pickFolder } from '../chat';
import { actions, useAppState } from '../store';
import { Badge } from '../ui/Badge';
import { Banner } from '../ui/Banner';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { IconButton } from '../ui/IconButton';
import { Menu, MenuDivider, MenuGroup, MenuItem } from '../ui/Menu';
import { Select } from '../ui/Select';
import { CloseIcon, FolderIcon, PlusIcon } from './icons';
import styles from './NewProject.module.css';

// `onPick` tells the list the folders picked so far, which it holds back until Create names the project (K-125).
export function NewProject({ agents, spaces, onPick, onClose }: { agents: UserDTO[]; spaces: Workspace[]; onPick: (ids: string[]) => void; onClose: () => void }) {
  const appPick = window.webchatDesktop?.pickFolder;
  const isApp = (agent: UserDTO) => !!appPick && agent.id === appAgentId();
  const [name, setName] = useState('');
  const [agentId, setAgentId] = useState(() => (agents.find(isApp) ?? agents.find((a) => a.online) ?? agents[0])?.id);
  const [picked, setPicked] = useState<string[]>([]);
  // The folders the machine listed when a folder window opened: the first new one it lists joins.
  const [before, setBefore] = useState<Set<string> | null>(null);
  const [busy, setBusy] = useState(false);
  // Sent: the agent's chat holds messages up to `after`, and a newer one may refuse the project.
  const [sent, setSent] = useState<{ workspace: string; name: string; after: number } | null>(null);
  const [error, setError] = useState('');
  const chat = useAgentChats().find((c) => c.members.some((m) => m.userId === agentId));
  const said = useAppState((s) => (chat ? s.messages[chat.id] : undefined));
  const agent = agents.find((a) => a.id === agentId);
  const here = spaces.filter((w) => w.agent.id === agentId);
  // A folder is in one project at most, as the agent holds it.
  const grouped = new Set(projectsOf(here).flatMap((p) => (p.name ? [p.id, ...(p.also ?? [])] : [])));
  const free = here.filter((w) => !grouped.has(w.id) && !picked.includes(w.id));

  useEffect(() => onPick(picked), [picked, onPick]);

  useEffect(() => {
    const fresh = before && spaces.find((w) => w.agent.id === agentId && !before.has(w.id));
    if (!fresh) return;
    setBefore(null);
    setPicked((p) => [...p, fresh.id]);
  }, [spaces, agentId, before]);

  // The project is made once the agent lists it; the pane shows no plain answer of the agent's, so a refusal shows here.
  useEffect(() => {
    if (!sent) return;
    if (spaces.some((w) => w.agent.id === agentId && w.id === sent.workspace && w.name === sent.name)) return onClose();
    const refused = said?.find((m) => m.id > sent.after && m.senderId === agentId && m.text === projectRefused(sent.name));
    if (!refused) return;
    setSent(null);
    setError(refused.text);
  }, [sent, spaces, said, agentId, onClose]);

  async function choose() {
    if (!agent) return;
    setError('');
    setBefore(new Set(here.map((w) => w.id)));
    try {
      if (isApp(agent)) {
        const picked = await appPick!();
        // A folder the agent holds already makes no new one to wait for.
        const known = picked.ok && here.find((w) => w.folder === picked.folder);
        if (!picked.ok || known) setBefore(null);
        if (!picked.ok) setError(picked.text);
        else if (known && grouped.has(known.id)) setError(`${folderName(known.folder)} is in another project already.`);
        else if (known) setPicked((p) => (p.includes(known.id) ? p : [...p, known.id]));
      } else {
        await pickFolder(agent.id);
        actions.addToast({ conversationId: null, title: 'Look at that machine', body: 'A folder window opens there. Pick a folder, then approve it here.' });
      }
    } catch (err) {
      setBefore(null);
      setError((err as Error).message);
    }
  }

  async function create() {
    setBusy(true);
    setError('');
    try {
      await makeProject(agentId!, { workspace: picked[0]!, name: name.trim(), also: picked.slice(1) });
      setSent({ workspace: picked[0]!, name: name.trim(), after: Math.max(0, ...(said ?? []).map((m) => m.id)) });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const rows = picked.flatMap((id) => here.find((w) => w.id === id) ?? []);
  return (
    <Dialog
      title="New project"
      onClose={onClose}
      busy={busy}
      footer={
        <button type="button" className="btn btn-primary" disabled={busy || !!sent || !name.trim() || !picked.length} onClick={() => void create()}>
          Create project
        </button>
      }
    >
      <Field label="Name" value={name} maxLength={LIMITS.projectNameLength} placeholder="Internship, Thesis, Side app" onChange={setName} data-autofocus />
      <Select
        label="Machine"
        value={String(agentId ?? '')}
        options={agents.map((a) => ({ value: String(a.id), label: `${isApp(a) ? `This computer · ${a.displayName}` : a.displayName}${a.online ? '' : ' · asleep'}` }))}
        onChange={(value) => {
          setAgentId(Number(value));
          setPicked([]);
          setBefore(null);
        }}
      />
      <div className={styles.head}>
        <span className={styles.label}>Folders</span>
        <Menu
          placement="below-end"
          width="min(320px, calc(100vw - 32px))"
          renderTrigger={(trigger) => (
            <button {...trigger} type="button" className="btn btn-secondary sm" disabled={!agent}>
              <PlusIcon width={14} height={14} /> Add
            </button>
          )}
        >
          {free.length > 0 && (
            <MenuGroup title="Recents on this machine">
              {free.map((w) => (
                <MenuItem key={w.id} label={folderName(w.folder)} description={w.folder} icon={<FolderIcon width={18} height={18} />} onClick={() => setPicked((p) => [...p, w.id])} />
              ))}
            </MenuGroup>
          )}
          {free.length > 0 && <MenuDivider />}
          <MenuItem label="Choose…" description={agent && isApp(agent) ? 'Opens a folder window' : 'Opens a folder window there; you approve it here'} icon={<FolderIcon width={18} height={18} />} onClick={() => void choose()} />
        </Menu>
      </div>
      {picked.length === 0 && !before && <p className={styles.empty}>Add the folders your agent works in.</p>}
      {rows.length > 0 && (
        <ul className={styles.list}>
          {rows.map(({ id, folder }, i) => (
            <li key={id} className={styles.row}>
              <FolderIcon width={18} height={18} />
              <span className={styles.text}>
                <strong>{folderName(folder)}</strong>
                <span>{folder}</span>
              </span>
              {i === 0 ? (
                <Badge label="Main" variant="info" />
              ) : (
                <button type="button" className="btn btn-ghost sm" onClick={() => setPicked((p) => [id, ...p.filter((other) => other !== id)])}>
                  Make main
                </button>
              )}
              <IconButton variant="ghost" label={`Remove ${folderName(folder)}`} icon={<CloseIcon />} onClick={() => setPicked((p) => p.filter((other) => other !== id))} />
            </li>
          ))}
        </ul>
      )}
      {before && <p className={styles.empty}>Waiting for the folder…</p>}
      {picked.length > 1 && <p className={styles.empty}>Chats start in the main folder, and can read and change the others too.</p>}
      {sent && <p className={styles.empty}>{agent?.online ? 'Your agent is making the project…' : 'Your agent is asleep. It makes the project when it wakes, within 10 minutes.'}</p>}
      {error && <Banner status="error" title={error} />}
    </Dialog>
  );
}
