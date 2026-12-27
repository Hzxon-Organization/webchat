import { useEffect, useMemo, useState } from 'react';
import { LIMITS } from '../../../shared/types';
import { replyBlock, threadPull, type Thread } from '../agents';
import { askChanges, askFix, tellAgent, tooLong } from '../chat';
import { commentsText, written, type LineComment } from '../comments';
import type { ChatMessage } from '../e2ee/keyring';
import { useAppState } from '../store';
import { Dialog } from '../ui/Dialog';
import { onComputer } from '../viewport';
import { useDraft } from './ChatView';
import { LostComments, type Comments } from './LineComments';
import { PAGE_ROOM } from './Markdown';
import { FileDiff, FileRow, githubLink } from './PullDetails';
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

const ANSWER_MS = 45_000;

const counted = (n: number) => `${n} ${n === 1 ? 'comment' : 'comments'}`;

function useAnswer({ thread, agentId }: Asked, field: 'changeList' | 'patch', ask: string | undefined, waiting: string) {
  const [late, setLate] = useState<string>();
  useEffect(() => {
    if (!ask) return;
    const timer = setTimeout(() => setLate(ask), ANSWER_MS);
    return () => clearTimeout(timer);
  }, [ask]);
  const answer = useAppState((s) => (ask ? s.messages[thread.conversationId]?.findLast((m) => m.senderId === agentId && m[field]?.to === ask) : undefined));
  return { answer, wait: !answer && <p className={styles.muted}>{ask && late === ask ? 'No answer came from your agent. Press Refresh to ask again.' : waiting}</p> };
}

function ChangedFile({ file, room, comments, ...asked }: Asked & { file: File; room: Room; comments: Comments }) {
  const [ask, setAsk] = useState<string>();
  const { answer, wait } = useAnswer(asked, 'patch', ask, 'Loading…');
  const text = answer?.patch?.text ?? '';
  const hunk = text.search(/^@@ /m);
  const notes = NOTES.filter(([mark]) => mark.test(hunk < 0 ? text : text.slice(0, hunk))).map(([, words]) => words);
  const own = comments.list.filter((c) => c.path === file.path);
  const notesHere = written(own).length;
  return (
    <FileRow
      path={file.path}
      added={file.added}
      removed={file.removed}
      tag={notesHere > 0 && counted(notesHere)}
      starts={notesHere > 0}
      onOpen={() => ask ?? setAsk(askChanges(asked.thread.conversationId, asked.thread.root, file.path))}
    >
      {wait}
      {answer && (notes.length > 0 || hunk < 0) && <p className={styles.muted}>{notes.join(' ') || answer.text}</p>}
      {hunk >= 0 && <FileDiff path={file.path} patch={text.slice(hunk)} room={room} cut={answer!.patch!.cut} comments={comments} />}
      {answer && hunk < 0 && <LostComments lost={own} {...comments} />}
    </FileRow>
  );
}

export function ChangesDialog({ where, onClose, ...asked }: Asked & { where: string; onClose: () => void }) {
  const { thread } = asked;
  const [ask, setAsk] = useState(() => askChanges(thread.conversationId, thread.root));
  const [room] = useState(() => ({ left: PAGE_ROOM }));
  const { answer, wait } = useAnswer(asked, 'changeList', ask, 'Asking your agent…');
  const list = answer?.changeList;
  const sum = (field: 'added' | 'removed') => list!.files.reduce((n, file) => n + (file[field] ?? 0), 0);
  const total = list ? list.files.length + (list.more ?? 0) : 0;
  const pull = threadPull(thread);
  const [kept, keep] = useDraft(`comments:${thread.root}`);
  const comments = useMemo<Comments>(() => ({ list: kept ? (JSON.parse(kept) as LineComment[]) : [], save: (next) => keep(next.length ? JSON.stringify(next) : '') }), [kept, thread.root]);
  const reply = commentsText(comments.list);
  const agent = useAppState((s) => s.users[asked.agentId]);
  const pending = useAppState((s) => s.pending);
  const blocked = replyBlock(thread, agent, pending) || tooLong(reply);

  function send() {
    const review = thread.state === 'waiting' ? thread.messages.findLast((m) => m.run?.kind === 'review') : undefined;
    void (thread.request === undefined ? tellAgent(thread.conversationId, thread.root, 'reply', reply) : askFix(thread.conversationId, thread.request, reply, review?.id));
    keep('');
    onClose();
  }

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
      footer={
        comments.list.length > 0 && (
          <>
            <p className={`${styles.muted} ${styles.grow}`}>
              {counted(written(comments.list).length)}, {reply.length.toLocaleString('en')} of {LIMITS.messageLength.toLocaleString('en')} characters. {blocked}
            </p>
            <button type="button" className="btn btn-primary" disabled={!reply || !!blocked} onClick={send}>
              Send comments
            </button>
          </>
        )
      }
    >
      {wait}
      {list && total === 0 && (
        <p className={styles.muted}>
          {answer.text} {pull && githubLink(`See ${pull.repo}#${pull.number}`, `https://github.com/${pull.repo}/pull/${pull.number}`)}
        </p>
      )}
      {list && total > 0 && (
        <>
          <p className={styles.muted}>
            <strong>{where}</strong>
            {list.branch && ` on ${list.branch}`}, compared with {list.base || 'its last commit'}. {total} {total === 1 ? 'file' : 'files'}
            {list.files.some((file) => file.added !== undefined) && (
              <>
                , <span className={styles.added}>+{sum('added')}</span> <span className={styles.deleted}>−{sum('removed')}</span>
                {list.more && ' in those listed here'}
              </>
            )}
            .
          </p>
          <p className={styles.muted}>This is everything changed there, also what you or another chat changed. Press a line to comment on it{onComputer() && ', or reach it with Tab and the arrow keys'}.</p>
          <ul className={styles.rows}>
            {list.files.map((file) => (
              <ChangedFile key={`${ask} ${file.path}`} file={file} room={room} comments={comments} {...asked} />
            ))}
          </ul>
          {list.more && (
            <p className={styles.muted}>
              {list.more} more {list.more === 1 ? 'file is' : 'files are'} missing here: the list is too long to send whole.
            </p>
          )}
        </>
      )}
      {list && <LostComments lost={comments.list.filter((c) => !list.files.some((file) => file.path === c.path))} cut={!!list.more} {...comments} />}
    </Dialog>
  );
}
