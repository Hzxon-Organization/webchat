import { useEffect, useState } from 'react';
import { folderConnected, LIMITS, noFolderWindow, projectRefused, type UserDTO } from '../../../shared/types';
import { appAgentId, folderName, projectsOf, useAgentChats, type Workspace } from '../agents';
import { makeProject, pickFolder } from '../chat';
import { useAppState } from '../store';
import { Badge } from '../ui/Badge';
import { Banner } from '../ui/Banner';
import { Dialog } from '../ui/Dialog';
import { Field } from '../ui/Field';
import { IconButton } from '../ui/IconButton';
import { Menu, MenuDivider, MenuGroup, MenuItem } from '../ui/Menu';
import { Select } from '../ui/Select';
import { AgentAsks } from './AgentAsks';
import { CloseIcon, FolderIcon, PlusIcon } from './icons';
import { closeTyped } from './ConfirmHost';
import styles from './NewProject.module.css';

export function NewProject({ agents, spaces, onPick, onClose }: { agents: UserDTO[]; spaces: Workspace[]; onPick: (ids: string[]) => void; onClose: () => void }) {
  const appPick = window.webchatDesktop?.pickFolder;
  const isApp = (agent: UserDTO) => !!appPick && agent.id === appAgentId();
  const [name, setName] = useState('');
  const [agentId, setAgentId] = useState(() => (agents.find(isApp) ?? agents.find((a) => a.online) ?? agents[0])?.id);
  const [picked, setPicked] = useState<string[]>([]);
  const [before, setBefore] = useState<{ ids: Set<string>; after: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ workspace: string; name: string; after: number } | null>(null);
  const [error, setError] = useState('');
  const chat = useAgentChats().find((c) => c.members.some((m) => m.userId === agentId));
  const said = useAppState((s) => (chat ? s.messages[chat.id] : undefined));
  const newest = () => Math.max(0, ...(said ?? []).map((m) => m.id));
  const agent = agents.find((a) => a.id === agentId);
  const here = spaces.filter((w) => w.agent.id === agentId);
  const grouped = new Set(projectsOf(here).flatMap((p) => (p.name ? [p.id, ...(p.also ?? [])] : [])));
  const free = here.filter((w) => !grouped.has(w.id) && !picked.includes(w.id));

  const take = ({ id, folder }: Workspace) => (grouped.has(id) ? setError(`${folderName(folder)} is in another project already.`) : setPicked((p) => (p.includes(id) ? p : [...p, id])));

  useEffect(() => onPick(picked), [picked, onPick]);

  useEffect(() => {
    if (!before) return;
    const fresh = spaces.find((w) => w.agent.id === agentId && !before.ids.has(w.id));
    const since = said?.filter((m) => m.id > before.after) ?? [];
    const failed = since.find(
      (m) => m.senderId === agentId && ((m.ask?.kind === 'connect' && m.ask.step === 'failed') || m.text.endsWith(folderConnected('')) || m.text.startsWith(noFolderWindow(''))),
    );
    if (!fresh && !failed && !since.some((m) => m.ask?.kind === 'connect' && m.ask.step === 'decline')) return;
    setBefore(null);
    const known = failed && here.find((w) => failed.text === folderConnected(w.folder));
    if (fresh) setPicked((p) => [...p, fresh.id]);
    else if (known) take(known);
    else if (failed) setError(failed.text);
  }, [spaces, said, agentId, before]);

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
    setBefore({ ids: new Set(here.map((w) => w.id)), after: newest() });
    try {
      if (isApp(agent)) {
        const picked = await appPick!();
        const known = picked.ok && here.find((w) => w.folder === picked.folder);
        if (!picked.ok || known) setBefore(null);
        if (!picked.ok) setError(picked.text);
        else if (known) take(known);
      } else await pickFolder(agent.id);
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
      setSent({ workspace: picked[0]!, name: name.trim(), after: newest() });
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
      onClose={() => void closeTyped(!!name.trim() && !sent, onClose)}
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
      {before && <p className={styles.empty}>{agent && isApp(agent) ? 'Waiting for the folder…' : 'A folder window opens on that machine. Pick a folder there, then approve it here.'}</p>}
      {before && agent && <AgentAsks folder={{ agentId: agent.id, after: before.after }} />}
      {picked.length > 1 && <p className={styles.empty}>Chats start in the main folder, and can read and change the others too.</p>}
      {sent && <p className={styles.empty}>{agent?.online ? 'Your agent is making the project…' : 'Your agent is asleep. It makes the project when it wakes, within 10 minutes.'}</p>}
      {error && <Banner status="error" title={error} />}
    </Dialog>
  );
}
