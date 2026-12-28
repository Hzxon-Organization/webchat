import { useEffect, useMemo, useState } from 'react';
import type { LibraryItem } from '../../../shared/context';
import { TamperedMessageError } from '../../../shared/e2ee';
import { approve, filesToReview, reject, type ReviewFile } from '../context';
import { showHidden } from '../hidden';
import { lineDiff } from '../docs';
import type { ChatDoc } from '../e2ee/keyring';
import { formatSize } from '../files';
import { Badge } from '../ui/Badge';
import { Banner } from '../ui/Banner';
import { CodeBlock } from '../ui/CodeBlock';
import { Collapsible } from '../ui/Collapsible';
import { Dialog } from '../ui/Dialog';
import styles from './ContextDialog.module.css';

const VARIANT = { New: 'success', Changed: 'warning', Removed: 'error', Unchanged: 'neutral' } as const;

const FileText = ({ file }: { file: ReviewFile }) =>
  useMemo(() => {
    const { text, before, state } = file;
    if (text === null) return <p className={styles.note}>Not shown: this file is not text, or it is too long. Approve only if you trust it.</p>;
    const isDiff = state === 'Changed' || state === 'Removed';
    return <CodeBlock code={!isDiff ? text : state === 'Removed' ? lineDiff(text, '') : lineDiff(before ?? '', text)} isDiff={isDiff} isWrapped hasCopyButton={false} />;
  }, [file]);

function FileFold({ file }: { file: ReviewFile }) {
  const [open, setOpen] = useState(file.isOpen);
  return (
    <Collapsible
      defaultIsOpen={file.isOpen}
      onOpen={() => setOpen(true)}
      trigger={
        <>
          <span className={styles.path}>{showHidden(file.path)}</span>
          {file.state && <Badge label={file.state} variant={VARIANT[file.state]} />}
          <span className={styles.size}>{formatSize(file.size)}</span>
        </>
      }
    >
      {open && <FileText file={file} />}
    </Collapsible>
  );
}

type Props = { doc: ChatDoc; item: LibraryItem; by: string; onClose: () => void };

export function SkillReview({ doc, item, by, onClose }: Props) {
  const [files, setFiles] = useState<ReviewFile[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    filesToReview(item).then(setFiles, (err: Error) =>
      setError(err instanceof TamperedMessageError ? `This skill was refused: its files are not the ones ${by} signed. Reject it and ask for it again.` : err.message),
    );
  }, []);

  async function decide(work: typeof approve) {
    setBusy(true);
    setError('');
    try {
      await work(doc, item);
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={`Review ${showHidden(item.newest.name)}`}
      onClose={onClose}
      busy={busy}
      width={760}
      phoneFullscreen
      footer={
        <>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void decide(reject)}>
            Reject
          </button>
          <button type="button" className="btn btn-primary" disabled={busy || !files} onClick={() => void decide(approve)}>
            Approve
          </button>
        </>
      }
    >
      <p className={styles.note}>
        {item.approved ? 'Changed' : 'Added'} by {by}. Once you approve, the agent of each member who ticks this skill follows these files on their laptop.
        {files?.some((f) => f.state) && ' Green lines are new, and red lines are gone.'}
      </p>
      {error && <Banner status="error" title={error} />}
      {files ? files.map((file) => <FileFold key={file.path} file={file} />) : !error && <p className={styles.note}>Loading…</p>}
    </Dialog>
  );
}
