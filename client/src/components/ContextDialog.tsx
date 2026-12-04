import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import type { LibraryItem } from '../../../shared/context';
import { LIMITS } from '../../../shared/types';
import { ownAgents, tickedSkills } from '../agents';
import { noteUse } from '../chat';
import { addEntry, approve, libraryDoc, loadLibrary, reject, remove, type Picked } from '../context';
import { formatSize } from '../files';
import { senderName, useAppState } from '../store';
import { Badge } from '../ui/Badge';
import { Banner } from '../ui/Banner';
import { Checkbox } from '../ui/Checkbox';
import { Dialog } from '../ui/Dialog';
import { List, ListItem } from '../ui/List';
import { confirmAction } from './ConfirmHost';
import { TrashIcon } from './icons';
import styles from './ContextDialog.module.css';

/**
 * A team's context library (R-091): files, folders and skills its members give their agents. Any
 * member adds or removes; a skill loads only in the version the owner approved, and only for those
 * who tick it for their own agents.
 */
export function ContextDialog({ projectId, onClose }: { projectId: number; onClose: () => void }) {
  const me = useAppState((s) => s.me);
  const users = useAppState((s) => s.users);
  const project = useAppState((s) => s.projects[projectId]);
  const conversations = useAppState((s) => s.conversations);
  const messages = useAppState((s) => s.messages);
  const doc = useAppState((s) => libraryDoc(s.docs, s.conversations, projectId));
  const [items, setItems] = useState<LibraryItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const agents = ownAgents(users, me?.id);
  const ticked = useMemo(() => tickedSkills({ users, me, conversations, messages }, projectId), [users, me, conversations, messages, projectId]);

  // Loads again whenever a save anywhere bumps the doc's version, which the sync carries.
  useEffect(() => {
    if (!doc) return setItems([]);
    let live = true;
    loadLibrary(doc).then((loaded) => live && setItems(loaded), (err: Error) => live && setError(err.message));
    return () => {
      live = false;
    };
  }, [doc?.id, doc?.version]);

  if (!me || !project) return null;
  const owner = project.ownerId === me.id;
  const nameOf = (id: number) => (id === me.id ? 'you' : senderName(users, id));
  const used = (items ?? []).reduce((sum, i) => sum + i.newest.bundle.size + (i.approved && i.approved !== i.newest ? i.approved.bundle.size : 0), 0);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // An entry of the same name takes the new version in its place, so changing a skill is uploading it again.
  const byName = (name: string) => items?.find((i) => i.newest.name === name);

  function picked(event: ChangeEvent<HTMLInputElement>, folder: boolean) {
    const files = [...(event.target.files ?? [])];
    event.target.value = '';
    if (files.length === 0) return;
    void run(async () => {
      if (folder) {
        const all: Picked[] = files.map((file) => ({ path: file.webkitRelativePath || file.name, file }));
        await addEntry(projectId, all, byName(all[0]!.path.split('/')[0]!));
      } else {
        for (const file of files) await addEntry(projectId, [{ path: file.name, file }], byName(file.name));
      }
    });
  }

  async function drop(item: LibraryItem) {
    const yes = await confirmAction({
      title: `Remove ${item.newest.name} from the team’s context?`,
      body: 'No agent of the team loads it after this. Its files are deleted from the server.',
      confirmLabel: 'Remove',
      destructive: true,
    });
    if (yes) await run(() => remove(doc!, item));
  }

  const tick = (item: LibraryItem, on: boolean) =>
    run(async () => {
      const text = `${on ? 'Use' : 'Stop using'} the skill ${item.newest.name} of ${project.name}`;
      await Promise.all(agents.map((agent) => noteUse(agent.id, projectId, item.id, on, text)));
    });

  const sorted = [...(items ?? [])].sort((a, b) => a.newest.name.localeCompare(b.newest.name));
  const [skills, files] = [sorted.filter((i) => i.newest.skill), sorted.filter((i) => !i.newest.skill)];
  const removeButton = (item: LibraryItem) => (
    <button type="button" className="btn btn-icon sm" aria-label={`Remove ${item.newest.name}`} title="Remove" disabled={busy} onClick={() => void drop(item)}>
      <TrashIcon width={16} height={16} />
    </button>
  );

  return (
    <Dialog title={`Context of ${project.name}`} onClose={onClose} busy={busy} width={560} phoneFullscreen>
      <p className={styles.note}>
        Files, folders and skills your team’s agents read when you ask them in {project.name}. A folder with a SKILL.md at its top is a skill. A skill loads only once{' '}
        {owner ? 'you approve' : `${nameOf(project.ownerId)} approves`} it, and only for those who tick it. Uploading a file or folder of the same name replaces it.
      </p>
      <div className={styles.actions}>
        <button type="button" className="btn btn-secondary" disabled={busy || items === null} onClick={() => filesInput.current?.click()}>
          Add files
        </button>
        <button type="button" className="btn btn-secondary" disabled={busy || items === null} onClick={() => folderInput.current?.click()}>
          Add a folder or skill
        </button>
        <span className={styles.used}>
          {formatSize(used)} of {LIMITS.contextBytes / 1024 / 1024} MB
        </span>
        <input ref={filesInput} type="file" multiple hidden onChange={(e) => picked(e, false)} />
        <input ref={folderInput} type="file" hidden {...{ webkitdirectory: '' }} onChange={(e) => picked(e, true)} />
      </div>
      {error && <Banner status="error" title={error} onDismiss={() => setError('')} />}
      {items === null ? (
        <p className={styles.note}>Loading…</p>
      ) : items.length === 0 ? (
        <p className={styles.note}>Nothing yet. Add the brief, the rubric, starter code or a skill that says how your team works.</p>
      ) : (
        <>
          {skills.length > 0 && (
            <List header="Skills" hasDividers isFlush>
              {skills.map((item) => {
                // `approved` is `newest` itself unless a change waits (libraryOf).
                const waiting = item.approved !== item.newest;
                return (
                  <ListItem
                    key={item.id}
                    label={
                      <span className={styles.label}>
                        {item.newest.name} <Badge label={waiting ? 'Waiting' : 'Approved'} variant={waiting ? 'warning' : 'success'} />
                      </span>
                    }
                    description={
                      <span className={styles.details}>
                        {item.newest.description && <span>{item.newest.description}</span>}
                        {waiting && <span>{item.approved ? `Changed by ${nameOf(item.by)}, waiting for approval` : `Added by ${nameOf(item.by)}, waiting for approval`}</span>}
                        {item.approved && agents.length > 0 && <Checkbox label="My agent uses it" checked={ticked.includes(item.id)} disabled={busy} onChange={(on) => void tick(item, on)} />}
                      </span>
                    }
                    endContent={
                      <span className={styles.end}>
                        {owner && waiting && (
                          <>
                            <button type="button" className="btn btn-primary sm" disabled={busy} onClick={() => void run(() => approve(doc!, item))}>
                              Approve
                            </button>
                            <button type="button" className="btn btn-secondary sm" disabled={busy} onClick={() => void run(() => reject(doc!, item))}>
                              Reject
                            </button>
                          </>
                        )}
                        {removeButton(item)}
                      </span>
                    }
                  />
                );
              })}
            </List>
          )}
          {files.length > 0 && (
            <List header="Files" hasDividers isFlush>
              {files.map((item) => (
                <ListItem
                  key={item.id}
                  label={item.newest.name}
                  description={`${item.newest.files.length > 1 ? `${item.newest.files.length} files, ` : ''}${formatSize(item.newest.bundle.size)}, added by ${nameOf(item.by)}`}
                  endContent={removeButton(item)}
                />
              ))}
            </List>
          )}
        </>
      )}
    </Dialog>
  );
}
