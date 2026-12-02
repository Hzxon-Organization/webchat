import { useMemo, useState } from 'react';
import { LIMITS } from '../../../shared/types';
import { createProject, openConversation, startDirectChat, startGroupChat } from '../chat';
import { useAppState } from '../store';
import { Banner } from '../ui/Banner';
import { Field } from '../ui/Field';
import { List } from '../ui/List';
import { Avatar } from './Avatar';
import { Dialog } from './Dialog';
import { PickItem } from './PickItem';
import { presenceText } from './format';
import styles from './NewChatDialog.module.css';

const NO_KEYS = 'Must sign in again to turn on encryption';

export type NewChatMode = 'person' | 'group' | 'project';

/** People and groups start from one list: pick one person or several. A project starts from the same list with a name. */
export function NewChatDialog({ initialMode = 'person', onClose }: { initialMode?: NewChatMode; onClose: () => void }) {
  const users = useAppState((s) => s.users);
  const projects = useAppState((s) => s.projects);
  const project = initialMode === 'project';
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [groupName, setGroupName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const people = useMemo(() => {
    const q = query.trim().toLowerCase();
    return Object.values(users)
      .filter((u) => !u.deleted)
      .filter((u) => !q || u.displayName.toLowerCase().includes(q) || u.username.toLowerCase().includes(q))
      .sort((a, b) => Number(b.online) - Number(a.online) || a.displayName.localeCompare(b.displayName));
  }, [users, query]);

  async function run(work: () => Promise<number>) {
    setBusy(true);
    setError('');
    try {
      const id = await work();
      onClose();
      await openConversation(id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // One person picked opens the chat with them; more make a group, named by its people unless named.
  function startChat() {
    const ids = [...picked];
    if (ids.length === 1) return run(() => startDirectChat(ids[0]));
    const named = groupName.trim() || ['You', ...ids.map((id) => users[id]?.displayName.split(' ')[0] ?? 'Someone')].join(', ');
    return run(() => startGroupChat(named.slice(0, LIMITS.groupTitleLength), ids));
  }
  const startProject = () => run(() => createProject(groupName.trim(), [...picked]));

  function toggle(id: number) {
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // A person reads by a project the user shares with them, as the design shows; else by when they were last here.
  const about = (userId: number) => Object.values(projects).find((p) => p.memberIds.includes(userId))?.name;

  return (
    <Dialog
      title={project ? 'New project' : 'New chat'}
      onClose={onClose}
      footer={
        project ? (
          <button type="button" className="btn btn-primary" onClick={() => void startProject()} disabled={busy || !groupName.trim()}>
            Create project
          </button>
        ) : (
          <button type="button" className="btn btn-primary" onClick={() => void startChat()} disabled={busy || picked.size === 0}>
            Start chat
          </button>
        )
      }
    >
      {(project || picked.size > 1) && (
        <Field
          label={project ? 'Project name' : 'Group name'}
          value={groupName}
          maxLength={project ? LIMITS.projectNameLength : LIMITS.groupTitleLength}
          onChange={setGroupName}
          placeholder={project ? 'Capstone, Thesis, Robotics club' : 'Optional'}
          data-autofocus={project || undefined}
        />
      )}

      <input
        className="field-input"
        aria-label="Search people"
        placeholder="Search people"
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        data-autofocus={!project || undefined}
      />

      {people.length > 0 && (
        <div className="people-list">
          <List hasDividers>
            {people.map((user) => (
              <PickItem
                key={user.id}
                label={user.displayName}
                description={user.keys ? (about(user.id) ?? presenceText(user)) : NO_KEYS}
                start={<Avatar name={user.displayName} seed={user.id} size={32} online={user.online} />}
                checked={picked.has(user.id)}
                onChange={() => toggle(user.id)}
                isDisabled={busy || !user.keys}
                isCheckboxEnd
              />
            ))}
          </List>
        </div>
      )}
      {people.length === 0 && (
        <p className={styles.empty}>{query ? 'Nobody matches.' : 'No one else has joined yet. Share the site address and the invite code.'}</p>
      )}

      {error && <Banner status="error" title={error} />}
    </Dialog>
  );
}
