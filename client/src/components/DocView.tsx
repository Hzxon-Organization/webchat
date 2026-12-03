// A shared doc in a project: its sections as Markdown, who is editing which, and each section's
// history (R-020). Editing a section locks it, so two people never write over each other.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DocSection } from '../../../shared/board';
import { LIMITS } from '../../../shared/types';
import { ApiError } from '../api';
import { holdReloadWhile } from '../build';
import { saveDraft, syncNow } from '../chat';
import {
  beginEditing,
  draftName,
  lineDiff,
  loadSections,
  markSeen,
  newSectionId,
  replaceSection,
  restoreSection,
  saveSection,
  sectionHistory,
  stopEditing,
  wordCount,
  type Editing,
} from '../docs';
import type { ChatDoc } from '../e2ee/keyring';
import { keyedQueue } from '../queue';
import { actions, senderName, store, useAppState } from '../store';
import { Banner } from '../ui/Banner';
import { CodeBlock } from '../ui/CodeBlock';
import { Field } from '../ui/Field';
import { IconButton } from '../ui/IconButton';
import { List, ListItem } from '../ui/List';
import { Dialog } from './Dialog';
import styles from './DocView.module.css';
import { formatAgo, formatListTime } from './format';
import { BackIcon, FileIcon, HistoryIcon, PencilIcon, PlusIcon, PrinterIcon } from './icons';
import { Markdown } from './Markdown';
import { confirmAction } from './ConfirmHost';

// A section's saves go out one at a time, so an older one never lands after a newer one.
const saveInOrder = keyedQueue();

export function DocView({ doc }: { doc: ChatDoc }) {
  const users = useAppState((s) => s.users);
  const meId = useAppState((s) => s.me?.id);
  const project = useAppState((s) => s.projects[s.conversations[doc.conversationId]?.projectId ?? -1]);
  const [sections, setSections] = useState<DocSection[] | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditingSection] = useState<Editing | null>(null);
  const [historyOf, setHistoryOf] = useState<DocSection | null>(null);

  // Every save grows the version, so the sections load again whenever anyone saves.
  useEffect(() => {
    let live = true;
    loadSections(doc).then(
      (loaded) => live && setSections(loaded),
      (err: Error) => live && setError(err.message),
    );
    markSeen(doc);
    return () => {
      live = false;
    };
  }, [doc.id, doc.version]);

  const nameOf = (id: number) => (id === meId ? 'You' : senderName(users, id));
  const lockOf = (section: string) => doc.locks.find((l) => l.section === section && l.userId !== meId);
  const list = sections ?? [];
  const words = useMemo(() => wordCount(list.map((s) => s.text)), [sections]);

  async function edit(id: string, saved: string, pos: number, isNew = false) {
    setError('');
    try {
      const section = await beginEditing(doc, id, saved, pos, isNew, () => store.get().docOpen === doc.id);
      if (section) setEditingSection(section);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  /** A new section after the one at `index`, or at the end. */
  function addAfter(index: number) {
    const before = list[index]?.pos ?? 0;
    const after = list[index + 1]?.pos;
    void edit(newSectionId(), '', after === undefined ? before + 1 : (before + after) / 2, true);
  }

  // A new section shows in its place while it is written, before its first save.
  const shown =
    editing && !list.some((s) => s.id === editing.id)
      ? [...list, { id: editing.id, text: '', pos: editing.pos, failed: false }].sort((a, b) => a.pos - b.pos)
      : list;

  return (
    <section className="chat doc-view">
      <header className="chat-header">
        <IconButton
          className="back-button"
          variant="ghost"
          label="Back to teams"
          onClick={() => actions.setDocOpen(null)}
          icon={<BackIcon />}
        />
        <span className="avatar avatar-square doc-avatar">
          <FileIcon />
        </span>
        <span className="chat-header-text">
          <strong>{doc.name}</strong>
          <span>
            {project?.name} · {nameOf(doc.updatedBy)} edited {formatAgo(doc.updatedAt)} · {words} words
          </span>
        </span>
        <IconButton variant="ghost" label="Export to PDF" onClick={() => print()} icon={<PrinterIcon />} />
      </header>
      <div className="doc-scroll">
        <article className="doc-page">
          <h1 className="doc-title">{doc.name}</h1>
          {error && <Banner status="error" title={error} />}
          {sections === null && !error && <p className={styles.note}>Loading…</p>}
          {shown.map((section, index) => {
            if (editing?.id === section.id) {
              return (
                <SectionEditor
                  key={editing.id}
                  doc={doc}
                  editing={editing}
                  onClose={(message) => {
                    setEditingSection(null);
                    setError(message ?? '');
                  }}
                />
              );
            }
            const lock = lockOf(section.id);
            return (
              <div key={section.id} className={`doc-section ${lock ? 'is-locked' : ''}`}>
                <div className="doc-section-tools">
                  {lock && <span className="doc-lock">{nameOf(lock.userId)} is editing</span>}
                  <IconButton
                    variant="ghost"
                    size="sm"
                    label="Edit section"
                    onClick={() => void edit(section.id, section.text, section.pos)}
                    disabled={editing !== null || !!lock || section.failed}
                    icon={<PencilIcon width={18} height={18} />}
                  />
                  <IconButton
                    variant="ghost"
                    size="sm"
                    label="Section history"
                    onClick={() => setHistoryOf(section)}
                    icon={<HistoryIcon width={18} height={18} />}
                  />
                  <IconButton
                    variant="ghost"
                    size="sm"
                    label="Add a section below"
                    onClick={() => addAfter(index)}
                    disabled={editing !== null}
                    icon={<PlusIcon width={18} height={18} />}
                  />
                </div>
                {section.failed ? (
                  <p className={styles.note}>This section could not be decrypted.</p>
                ) : section.text.trim() ? (
                  <Markdown text={section.text} />
                ) : (
                  <p className={styles.note}>Empty section</p>
                )}
              </div>
            );
          })}
          {sections !== null && (
            <button type="button" className="btn btn-secondary doc-add" onClick={() => addAfter(list.length - 1)} disabled={editing !== null}>
              <PlusIcon width={18} height={18} />
              Add a section
            </button>
          )}
        </article>
      </div>
      {historyOf && <HistoryDialog doc={doc} section={historyOf} nameOf={nameOf} onClose={() => setHistoryOf(null)} />}
    </section>
  );
}

/**
 * Edits one section, for a doc or a board card. Done shows it rendered, so there is no preview. A
 * card with an owner offers Delete only to its owner (the card-owner decision).
 */
export function SectionEditor({
  doc,
  editing,
  onClose,
  canDelete = true,
  toSave,
}: {
  doc: ChatDoc;
  editing: Editing;
  onClose: (message?: string) => void;
  canDelete?: boolean;
  /** What a save writes for the text typed, as a board card keeps the review lines that stand. */
  toSave?: (text: string) => string;
}) {
  const [text, setText] = useState(editing.text);
  const [status, setStatus] = useState('');
  const latest = useRef(text);
  latest.current = text;
  const saved = useRef(editing.saved);
  // A new section reaches the server on its first save, which a cancel takes back. Once cancelled,
  // nothing saves, not even the save on leaving.
  const stored = useRef(!editing.isNew);
  const dropped = useRef(false);
  const mounted = useRef(true);
  const draft = draftName(doc.id, editing.id);

  /** Saves what the editor holds, unless the server has it already. */
  const flush = () =>
    saveInOrder(editing.id, async () => {
      const content = latest.current;
      if (dropped.current || content === saved.current) return;
      setStatus('Saving…');
      await saveSection(doc, editing.id, { text: toSave ? toSave(content) : content, pos: editing.pos });
      stored.current = true;
      saved.current = content;
      if (latest.current === content) {
        setStatus('Saved');
        saveDraft(draft, '');
      }
    });

  function fail(err: unknown) {
    if (err instanceof ApiError && err.code === 'not_locked') {
      void stopEditing(editing.session).catch(() => undefined);
      onClose('Someone else is editing this section now. What you wrote stays on this device, and comes back when you edit it again.');
    } else {
      setStatus((err as Error).message);
    }
  }

  // A reload address cannot name the section, so a reload would close the editor (K-63).
  useEffect(() => holdReloadWhile(() => true), []);

  // Each change goes to the device at once, and to the server after a pause in typing.
  useEffect(() => {
    if (text === saved.current) return;
    saveDraft(draft, text);
    const timer = setTimeout(() => flush().catch(fail), 1000);
    return () => clearTimeout(timer);
  }, [text]);

  // Leaving the doc saves the section and frees it. React mounts twice in development, so the
  // timer lets the second mount cancel what the first one's unmount would do.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      setTimeout(() => {
        if (!mounted.current) void flush().finally(() => stopEditing(editing.session)).catch(() => undefined);
      });
    };
  }, []);

  async function done() {
    try {
      await flush();
      await stopEditing(editing.session);
      onClose();
      void syncNow();
    } catch (err) {
      fail(err);
    }
  }

  async function remove() {
    if (
      !(await confirmAction({
        title: 'Delete this section from the doc?',
        body: 'Its history stays.',
        confirmLabel: 'Delete section',
      }))
    )
      return;
    try {
      await saveInOrder(editing.id, () =>
        saveSection(doc, editing.id, {
          text: saved.current,
          pos: editing.pos,
          removed: true,
        }),
      );
      saveDraft(draft, '');
      await stopEditing(editing.session);
      onClose();
      void syncNow();
    } catch (err) {
      fail(err);
    }
  }

  /** Drops a new section, or puts an old one back as it was when the editor opened: a pause in typing saved over it. */
  async function cancel() {
    dropped.current = true;
    try {
      await saveInOrder(editing.id, async () => {
        if (editing.isNew) {
          if (stored.current)
            await saveSection(doc, editing.id, { text: saved.current, pos: editing.pos, removed: true });
        } else if (saved.current !== editing.saved) {
          await saveSection(doc, editing.id, { text: editing.saved, pos: editing.pos });
        }
      });
      saveDraft(draft, '');
      await stopEditing(editing.session);
      onClose();
      void syncNow();
    } catch (err) {
      dropped.current = false;
      fail(err);
    }
  }

  return (
    <div
      className="doc-section doc-editor"
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.nativeEvent.isComposing) return;
        if (text === editing.saved) return void cancel();
        // Kept from a dialog around the editor, such as a card's peek, which would close and leave the question behind.
        e.preventDefault();
        e.stopPropagation();
        void confirmAction({ title: 'Discard your changes?', body: 'What you wrote since you opened the editor is lost.', confirmLabel: 'Discard' }).then(
          (yes) => void (yes && cancel()),
        );
      }}
    >
      <textarea
        className="field-input doc-textarea"
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={Math.max(6, text.split('\n').length + 1)}
        maxLength={LIMITS.docSectionLength}
        placeholder="Write in Markdown: ## Heading, - list, - [ ] task, **bold**, | table |"
        autoFocus
      />
      <div className="doc-editor-actions">
        {!editing.isNew && canDelete && (
          <button type="button" className="btn btn-danger" onClick={() => void remove()}>
            Delete
          </button>
        )}
        <span className={`doc-editor-status ${styles.muted}`}>{status}</span>
        <button type="button" className="btn btn-secondary" onClick={() => void cancel()}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary" onClick={() => void done()}>
          Done
        </button>
      </div>
    </div>
  );
}

/** Opened by the pencil next to the doc's name in the sidebar. */
export function RenameDialog({ doc, onClose }: { doc: ChatDoc; onClose: () => void }) {
  const [name, setName] = useState(doc.name);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      await replaceSection(doc, 'title', { text: name.trim() });
      onClose();
      void syncNow();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Dialog title="Rename doc" onClose={onClose}>
      <form
        className={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) void save();
        }}
      >
        <Field label="Title" value={name} onChange={(v) => setName(v.slice(0, LIMITS.docTitleLength))} data-autofocus />
        {error && <Banner status="error" title={error} />}
        <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()} aria-busy={busy}>
          Save
        </button>
      </form>
    </Dialog>
  );
}

type History = Awaited<ReturnType<typeof sectionHistory>>;

/** A section's editing sessions, newest first. Each shows what it changed, and an older one can come back. */
export function HistoryDialog(props: HistoryProps) {
  return (
    <Dialog title="Section history" onClose={props.onClose}>
      <SectionHistory {...props} />
    </Dialog>
  );
}

type HistoryProps = { doc: ChatDoc; section: DocSection; nameOf: (id: number) => string; onClose: () => void };

/** The history alone, for a board card's peek, which shows it in place of the card rather than in a second dialog. */
export function SectionHistory(props: HistoryProps) {
  const { doc, section, nameOf, onClose } = props;
  const [entries, setEntries] = useState<History | null>(null);
  const [picked, setPicked] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    sectionHistory(doc, section.id).then(setEntries, (err: Error) => setError(err.message));
  }, []);

  const entry = entries?.[picked];
  const before = entries?.[picked + 1]?.content?.text ?? '';
  const diff = useMemo(() => entry?.content && lineDiff(before, entry.content.removed ? '' : entry.content.text), [entry, before]);

  async function restore() {
    setBusy(true);
    try {
      await restoreSection(doc, section, entry!.content!.text);
      onClose();
      void syncNow();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <>
      {entries === null && !error && <p className={styles.note}>Loading…</p>}
      {entries && (
        <List listStyle="decimal" isFlush>
          {entries.map(({ revision }, i) => (
            <ListItem
              key={revision.id}
              label={nameOf(revision.authorId)}
              endContent={<span className={styles.muted}>{formatListTime(revision.updatedAt)}</span>}
              isSelected={i === picked}
              onClick={() => setPicked(i)}
            />
          ))}
        </List>
      )}
      {entry && !entry.content && <p className={styles.note}>This version could not be decrypted.</p>}
      {diff && (
        <CodeBlock
          title="What this version changed"
          isDiff
          hasCopyButton={false}
          code={diff.map((line) => (line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' ') + line.text).join('\n')}
        />
      )}
      {error && <Banner status="error" title={error} />}
      {picked > 0 && entry?.content && (
        <button type="button" className="btn btn-secondary" onClick={() => void restore()} disabled={busy}>
          Restore this version
        </button>
      )}
    </>
  );
}
