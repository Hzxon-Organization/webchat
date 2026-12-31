import { useEffect, useMemo, useRef, useState } from 'react';
import type { DocSection } from '../../../shared/board';
import { LIMITS } from '../../../shared/types';
import { ApiError } from '../api';
import { holdReloadWhile } from '../build';
import { loadDraft, saveDraft, syncNow, tooLong } from '../chat';
import {
  beginEditing,
  draftName,
  lineDiff,
  loadSections,
  lostName,
  markSeen,
  NEW_SECTION,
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
import { isComposing } from '../viewport';
import { Banner } from '../ui/Banner';
import { CodeBlock } from '../ui/CodeBlock';
import { Field } from '../ui/Field';
import { IconButton } from '../ui/IconButton';
import { List, ListItem } from '../ui/List';
import { Dialog } from './Dialog';
import styles from './DocView.module.css';
import { formatAgo, formatListTime } from './format';
import { BackIcon, FileIcon, HistoryIcon, PencilIcon, PlusIcon, PrinterIcon } from './icons';
import { Markdown, PAGE_ROOM } from './Markdown';
import { closeTyped, confirmAction } from './ConfirmHost';

const saveInOrder = keyedQueue();

export async function openSection(...asked: Parameters<typeof beginEditing>) {
  try {
    return await beginEditing(...asked);
  } catch (err) {
    if (!(err instanceof ApiError && err.code === 'own_lock')) throw err;
    const here = await confirmAction({
      title: 'Edit here instead?',
      body: 'You are editing this section in another tab or on another device. What you saved there stays in the history.',
      confirmLabel: 'Edit here',
      destructive: false,
    });
    const [doc, section, shown, pos, isNew, open] = asked;
    return here ? beginEditing(doc, section, shown, pos, isNew, open, true) : undefined;
  }
}

const A4_WIDTH_MM = 210;
const MARGIN_MM = 20;
const PX_PER_MM = 96 / 25.4;
const PAPER_PX = (A4_WIDTH_MM - 2 * MARGIN_MM) * PX_PER_MM;

export function fitPaper() {
  for (const table of document.querySelectorAll<HTMLElement>('.markdown table')) {
    table.style.width = 'min-content';
    table.classList.toggle('is-wide', table.offsetWidth > PAPER_PX);
    table.style.width = '';
  }
  for (const block of document.querySelectorAll<HTMLElement>('.markdown .math-block')) {
    block.style.width = 'min-content';
    block.style.setProperty('--fit', `${Math.min(1, PAPER_PX / block.scrollWidth)}`);
    block.style.width = '';
  }
}

export function DocView({ doc }: { doc: ChatDoc }) {
  const users = useAppState((s) => s.users);
  const meId = useAppState((s) => s.me?.id);
  const project = useAppState((s) => s.projects[s.conversations[doc.conversationId]?.projectId ?? -1]);
  const [sections, setSections] = useState<DocSection[] | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditingSection] = useState<Editing | null>(null);
  const [historyOf, setHistoryOf] = useState<DocSection | null>(null);
  const [unsaved, setUnsaved] = useState(false);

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

  useEffect(() => {
    let live = true;
    void loadDraft(draftName(doc.id, NEW_SECTION)).then((text) => live && setUnsaved(!!text));
    return () => {
      live = false;
    };
  }, [doc.id, doc.version, editing]);

  useEffect(() => {
    window.addEventListener('beforeprint', fitPaper);
    return () => window.removeEventListener('beforeprint', fitPaper);
  }, []);

  const nameOf = (id: number) => (id === meId ? 'You' : senderName(users, id));
  const lockOf = (section: string) => doc.locks.find((l) => l.section === section && l.userId !== meId);
  const list = sections ?? [];
  const words = useMemo(() => wordCount(list.map((s) => s.text)), [sections]);
  const room = useMemo(() => ({ left: PAGE_ROOM }), [sections, editing]);

  async function edit(id: string, saved: string, pos: number, isNew = false) {
    setError('');
    try {
      const section = await openSection(doc, id, saved, pos, isNew, () => store.get().docOpen === doc.id);
      if (section) setEditingSection(section);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const page = useRef<HTMLElement>(null);
  const edited = useRef<string>(undefined);
  useEffect(() => {
    if (!editing && edited.current && document.activeElement === document.body) {
      const button = (of: string) => page.current?.querySelector<HTMLElement>(`[data-edit=${JSON.stringify(of)}]:not(:disabled)`);
      (button(edited.current) ?? button('new'))?.focus();
    }
    edited.current = editing?.id;
  }, [editing]);

  function addAfter(index: number) {
    const before = list[index]?.pos ?? 0;
    const after = list[index + 1]?.pos;
    void edit(newSectionId(), '', after === undefined ? before + 1 : (before + after) / 2, true);
  }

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
        <article ref={page} className="doc-page">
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
                    data-edit={section.id}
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
                  <Markdown text={section.text} room={room} />
                ) : (
                  <p className={styles.note}>Empty section</p>
                )}
              </div>
            );
          })}
          {sections !== null && (
            <button type="button" data-edit="new" className="btn btn-secondary doc-add" onClick={() => addAfter(list.length - 1)} disabled={editing !== null}>
              <PlusIcon width={18} height={18} />
              {unsaved && !editing ? 'Go on with your new section' : 'Add a section'}
            </button>
          )}
        </article>
      </div>
      {historyOf && <HistoryDialog doc={doc} section={historyOf} nameOf={nameOf} onClose={() => setHistoryOf(null)} />}
    </section>
  );
}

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
  toSave?: (text: string) => string;
}) {
  const [text, setText] = useState(editing.text);
  const [status, setStatus] = useState('');
  const latest = useRef(text);
  latest.current = text;
  const saved = useRef(editing.saved);
  const stored = useRef(!editing.isNew);
  const dropped = useRef(false);
  const mounted = useRef(true);
  const [changed, setChanged] = useState(editing.changed);
  const asks = useRef(editing.changed);
  const settle = () => {
    asks.current = false;
    setChanged(false);
  };
  const nameOfDraft = () => draftName(doc.id, stored.current ? editing.id : NEW_SECTION);
  const baseOfDraft = () => (asks.current ? undefined : saved.current);
  const keep = (typed: string) => saveDraft(nameOfDraft(), typed, baseOfDraft());

  const flush = () =>
    saveInOrder(editing.id, async () => {
      const content = latest.current;
      if (dropped.current || asks.current || content === saved.current) return;
      const long = tooLong(content, Math.max(LIMITS.docSectionLength, editing.saved.length), 'save here');
      if (long) throw new Error(long);
      setStatus('Saving…');
      await saveSection(doc, editing.id, { text: toSave ? toSave(content) : content, pos: editing.pos });
      if (!stored.current) keep('');
      stored.current = true;
      saved.current = content;
      if (latest.current === content) setStatus('Saved');
      keep(latest.current === content ? '' : latest.current);
    });

  function fail(err: unknown) {
    if (err instanceof ApiError && err.code === 'not_locked') {
      void stopEditing(editing.session).catch(() => undefined);
      if (!dropped.current) saveDraft(lostName(nameOfDraft()), latest.current, baseOfDraft());
      onClose(`This section is being edited somewhere else now. What you wrote stays on this device, and comes back when you ${stored.current ? 'edit it' : 'add a section'} again.`);
    } else {
      setStatus((err as Error).message);
    }
  }

  useEffect(() => holdReloadWhile(() => true), []);

  useEffect(() => {
    keep(text === saved.current ? '' : text);
    if (text === saved.current) return;
    const timer = setTimeout(() => flush().catch(fail), 1000);
    return () => clearTimeout(timer);
  }, [text]);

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
    settle();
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
      keep('');
      await stopEditing(editing.session);
      onClose();
      void syncNow();
    } catch (err) {
      fail(err);
    }
  }

  async function useNewer() {
    if (!(await confirmAction({ title: 'Use the newer text?', body: 'What you wrote here is lost.', confirmLabel: 'Use the newer text' }))) return;
    settle();
    keep('');
    setText(saved.current);
  }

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
      keep('');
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
        if (e.key !== 'Escape' || isComposing(e)) return;
        if (text === editing.saved) return void cancel();
        e.preventDefault();
        e.stopPropagation();
        void confirmAction({ title: 'Discard your changes?', body: 'What you wrote since you opened the editor is lost.', confirmLabel: 'Discard' }).then(
          (yes) => void (yes && cancel()),
        );
      }}
    >
      {changed && (
        <>
          <Banner
            status="warning"
            title="This text changed after you wrote yours"
            description="Yours is not saved yet. Done puts it in place of the newer one, which stays in the history."
            endContent={
              <button type="button" className="btn btn-secondary" onClick={() => void useNewer()}>
                Use the newer text
              </button>
            }
          />
          <CodeBlock title="What your text would change" isDiff hasCopyButton={false} code={lineDiff(editing.saved, text)} />
        </>
      )}
      <textarea
        className="field-input doc-textarea"
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={Math.max(6, text.split('\n').length + 1)}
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
    <Dialog title="Rename doc" onClose={() => void closeTyped(name !== doc.name, onClose)} busy={busy}>
      <form
        className={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) void save();
        }}
      >
        <Field label="Title" value={name} maxLength={LIMITS.docTitleLength} onChange={setName} data-autofocus />
        {error && <Banner status="error" title={error} />}
        <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()} aria-busy={busy}>
          Save
        </button>
      </form>
    </Dialog>
  );
}

type History = Awaited<ReturnType<typeof sectionHistory>>;

export function HistoryDialog(props: HistoryProps) {
  return (
    <Dialog title="Section history" onClose={props.onClose}>
      <SectionHistory {...props} />
    </Dialog>
  );
}

type HistoryProps = { doc: ChatDoc; section: DocSection; nameOf: (id: number) => string; onClose: () => void };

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
      {diff != null && <CodeBlock title="What this version changed" isDiff hasCopyButton={false} code={diff} />}
      {error && <Banner status="error" title={error} />}
      {picked > 0 && entry?.content && (
        <button type="button" className="btn btn-secondary" onClick={() => void restore()} disabled={busy}>
          Restore this version
        </button>
      )}
    </>
  );
}
