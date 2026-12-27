import { useState } from 'react';
import type { Thread } from '../agents';
import { askChanges } from '../chat';
import type { ChatMessage } from '../e2ee/keyring';
import { useAppState } from '../store';
import { Dialog } from '../ui/Dialog';
import { PAGE_ROOM } from './Markdown';
import { FileDiff, FileRow } from './PullDetails';
import type { Room } from './RichText';
import styles from './PullDetails.module.css';

type Asked = { thread: Thread; agentId: number };
type File = NonNullable<ChatMessage['changeList']>['files'][number];

const NOTES: Array<[RegExp, string]> = [
  [/^new file mode/m, 'A new file.'],
  [/^deleted file mode/m, 'A deleted file.'],
  [/^old mode/m, 'Its mode changed.'],
  [/mode 120000$/m, 'A symbolic link. Its line is where it points, and nothing was read from there.'],
  [/^Binary files/m, 'A binary file, so it has no lines to show.'],
];

const useAnswer = ({ thread, agentId }: Asked, field: 'changeList' | 'patch', ask: string | undefined) =>
  useAppState((s) => (ask ? s.messages[thread.conversationId]?.findLast((m) => m.senderId === agentId && m[field]?.to === ask) : undefined));

function ChangedFile({ file, room, ...asked }: Asked & { file: File; room: Room }) {
  const [ask, setAsk] = useState<string>();
  const answer = useAnswer(asked, 'patch', ask);
  const text = answer?.patch?.text ?? '';
  const hunk = text.search(/^@@ /m);
  const notes = NOTES.filter(([mark]) => mark.test(hunk < 0 ? text : text.slice(0, hunk))).map(([, words]) => words);
  return (
    <FileRow path={file.path} added={file.added} removed={file.removed} onOpen={() => ask ?? setAsk(askChanges(asked.thread.conversationId, asked.thread.root, file.path))}>
      {!answer && <p className={styles.muted}>Loading…</p>}
      {answer && (notes.length > 0 || hunk < 0) && <p className={styles.muted}>{notes.join(' ') || answer.text}</p>}
      {hunk >= 0 && <FileDiff path={file.path} patch={text.slice(hunk)} room={room} cut={answer!.patch!.cut} />}
    </FileRow>
  );
}

export function ChangesDialog({ where, onClose, ...asked }: Asked & { where: string; onClose: () => void }) {
  const { thread } = asked;
  const [ask, setAsk] = useState(() => askChanges(thread.conversationId, thread.root));
  const [room] = useState(() => ({ left: PAGE_ROOM }));
  const answer = useAnswer(asked, 'changeList', ask);
  const list = answer?.changeList;
  const sum = (field: 'added' | 'removed') => list!.files.reduce((n, file) => n + (file[field] ?? 0), 0);
  const total = list ? list.files.length + (list.more ?? 0) : 0;
  const ran = thread.messages.findLast((m) => m.run && 'pull' in m.run && m.run.pull)?.run;
  const pull = ran && 'pull' in ran ? ran.pull : undefined;
  return (
    <Dialog
      title="Changes"
      onClose={onClose}
      width={760}
      maxHeight="min(860px, 90dvh)"
      phoneFullscreen
      headerEnd={
        <button type="button" className="btn btn-secondary sm" onClick={() => setAsk(askChanges(thread.conversationId, thread.root))}>
          Refresh
        </button>
      }
    >
      {!list && <p className={styles.muted}>Asking your agent…</p>}
      {list && total === 0 && (
        <p className={styles.muted}>
          {answer.text}
          {pull && (
            <>
              {' '}
              <a href={`https://github.com/${pull.repo}/pull/${pull.number}`} target="_blank" rel="noopener noreferrer">
                See {pull.repo}#{pull.number}
              </a>
            </>
          )}
        </p>
      )}
      {list && total > 0 && (
        <>
          <p className={styles.muted}>
            <strong>{where}</strong>
            {list.branch && ` on ${list.branch}`}, compared with {list.base || 'its last commit'}. {total} {total === 1 ? 'file' : 'files'}, <span className={styles.added}>+{sum('added')}</span>{' '}
            <span className={styles.deleted}>−{sum('removed')}</span>.
          </p>
          <p className={styles.muted}>This is everything changed in that folder, also what you or another chat changed.</p>
          <ul className={styles.rows}>
            {list.files.map((file) => (
              <ChangedFile key={`${ask} ${file.path}`} file={file} room={room} {...asked} />
            ))}
          </ul>
          {list.more && (
            <p className={styles.muted}>
              {list.more} more {list.more === 1 ? 'file is' : 'files are'} missing here: the list is too long to send whole.
            </p>
          )}
        </>
      )}
    </Dialog>
  );
}
