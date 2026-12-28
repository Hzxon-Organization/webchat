import { memo, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { MergeMethod, PullCheckDTO, PullDetailsDTO, PullFileDTO, PullFilesDTO, ReviewEvent } from '../../../shared/types';
import { api, ApiError } from '../api';
import { isAt, written } from '../comments';
import { patchStart } from '../diff';
import { refreshGithub } from '../github';
import { useAppState, type PullRef } from '../store';
import { Collapsible } from '../ui/Collapsible';
import { Dialog } from '../ui/Dialog';
import { DiffTable } from '../ui/DiffTable';
import { RadioList, RadioListItem } from '../ui/RadioList';
import { Select } from '../ui/Select';
import { StatusDot } from '../ui/StatusDot';
import { TextArea } from '../ui/TextArea';
import { confirmAction } from './ConfirmHost';
import { formatAgo } from './format';
import { CommentField, LostComments, type Comments } from './LineComments';
import { Markdown, PAGE_ROOM } from './Markdown';
import { PullTags, RUN_TAGS, Tag } from './PullTags';
import type { Room } from './RichText';
import styles from './PullDetails.module.css';

const TEXT_LENGTH = 10_000;

const CHECK_DOTS: Record<PullCheckDTO['state'], [Parameters<typeof StatusDot>[0]['variant'], string]> = {
  success: ['success', 'Passed'],
  failure: ['error', 'Failed'],
  pending: ['warning', 'Running'],
  skipped: ['neutral', 'Skipped'],
};

const VERDICTS: Record<PullDetailsDTO['reviews'][number]['state'], string> = {
  approved: 'approved',
  changes_requested: 'requested changes',
  commented: 'commented',
  dismissed: 'review dismissed',
};

export const githubLink = (label: string, href: string | null) =>
  href && (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {label}
    </a>
  );

export function PullText({ text, url, room }: { text: string; url: string; room: Room }) {
  return (
    <>
      <Markdown text={text.slice(0, TEXT_LENGTH)} room={room} />
      {text.length > TEXT_LENGTH && <p className={styles.muted}>The rest is on {githubLink('GitHub', url)}.</p>}
    </>
  );
}

function Moved({ onReload }: { onReload: () => void }) {
  return (
    <div className={styles.actions}>
      <p className={styles.error}>Someone pushed to it since you opened it. Load it again to see the new commits.</p>
      <button type="button" className="btn btn-secondary sm" onClick={onReload}>
        Load again
      </button>
    </div>
  );
}

export function PullDetails({ pull, onClose, peek }: { pull: PullRef; onClose: () => void; peek?: () => void }) {
  const viewer = useAppState((s) => s.github?.account?.login ?? null);
  const [details, setDetails] = useState<PullDetailsDTO | null>(null);
  const [error, setError] = useState('');
  const [loads, setLoads] = useState(0);
  const [opened, setOpened] = useState('');
  const opening = useRef(true);
  const [reviewing, setReviewing] = useState(false);
  const [reviewBody, setReviewBody] = useState('');
  useEffect(() => {
    opening.current = true;
  }, [pull.repo, pull.number]);
  useEffect(() => {
    let live = true;
    setError('');
    api.githubPull(pull.repo, pull.number).then(
      (found) => {
        if (!live) return;
        setDetails(found);
        if (opening.current) setOpened(found.head);
        opening.current = false;
      },
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, [pull.repo, pull.number, loads]);
  useEffect(() => {
    if (details?.line == null) return;
    const timer = setTimeout(() => setLoads((n) => n + 1), 20_000);
    return () => clearTimeout(timer);
  }, [details]);

  function reload() {
    opening.current = true;
    setLoads((n) => n + 1);
  }

  const texts = [details?.body, ...(details?.comments.list ?? []).map((comment) => comment.body)].join('\0');
  const room = useMemo(() => ({ left: PAGE_ROOM }), [texts]);
  const ownPull = Boolean(viewer && details?.author && viewer.toLowerCase() === details.author.toLowerCase());

  async function handleClose() {
    if (
      reviewing &&
      reviewBody.trim() &&
      !(await confirmAction({
        title: 'Discard this review?',
        body: 'Your review comment has not been sent.',
        confirmLabel: 'Discard',
      }))
    ) {
      return;
    }
    onClose();
  }

  return (
    <Dialog title={details ? `${details.title} #${details.number}` : `${pull.repo}#${pull.number}`} onClose={() => void handleClose()} width={760} maxHeight="min(860px, 90dvh)" phoneFullscreen>
      {error && <p className={styles.muted}>{error}</p>}
      {!details && !error && <p className={styles.muted}>Loading…</p>}
      {details && (
        <>
          <div className={styles.tags}>
            {details.state === 'open' ? <Tag tone="info">Open</Tag> : <Tag tone={RUN_TAGS[details.state][0]}>{RUN_TAGS[details.state][1]}</Tag>}
            <PullTags pull={{ ...details, checks: null }} />
          </div>
          <p className={styles.muted}>
            {details.author ?? 'Someone'} wants to merge <code>{details.branch}</code> into <code>{details.base}</code> · opened {formatAgo(details.createdAt)} ·{' '}
            <span className={styles.added}>+{details.additions}</span> <span className={styles.deleted}>−{details.deletions}</span>
          </p>
          <div className={styles.actions}>
            {details.state === 'open' && (
              <button
                type="button"
                className="btn btn-secondary sm"
                aria-expanded={reviewing}
                onClick={() => setReviewing((open) => !open)}
              >
                Review
              </button>
            )}
            {peek && (
              <button type="button" className="btn btn-secondary sm" onClick={peek}>
                Open the card
              </button>
            )}
            {githubLink('Open on GitHub', details.url)}
          </div>

          {details.state === 'open' && reviewing && (
            <ReviewBox
              details={details}
              opened={opened}
              own={ownPull}
              body={reviewBody}
              onBodyChange={setReviewBody}
              onCancel={() => {
                setReviewing(false);
                setReviewBody('');
              }}
              onReload={reload}
              onDone={() => {
                setReviewing(false);
                setReviewBody('');
                setLoads((n) => n + 1);
                void refreshGithub(true);
              }}
            />
          )}

          {details.state === 'open' && (
            <MergeBox
              details={details}
              opened={opened}
              onReload={reload}
              onDone={() => {
                setLoads((n) => n + 1);
                void refreshGithub(true);
              }}
            />
          )}

          <section className={styles.section}>
            <h3>Description</h3>
            {details.body.trim() ? <PullText text={details.body} url={details.url} room={room} /> : <p className={styles.muted}>No description.</p>}
          </section>

          <Checks details={details} />

          <section className={styles.section}>
            <h3>Reviews</h3>
            {details.reviews.length === 0 && details.requested.length === 0 ? (
              <p className={styles.muted}>No reviews yet.</p>
            ) : (
              <ul className={styles.rows}>
                {details.reviews.map((review) => (
                  <li key={review.login}>
                    {review.login} {VERDICTS[review.state]}
                  </li>
                ))}
                {details.requested.map((login) => (
                  <li key={login} className={styles.muted}>
                    Waiting for {login}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className={styles.section}>
            <h3>Comments</h3>
            {details.comments.total > details.comments.list.length && (
              <p className={styles.muted}>
                {details.comments.total - details.comments.list.length} earlier comments are on {githubLink('GitHub', details.url)}.
              </p>
            )}
            {details.comments.list.length === 0 ? (
              <p className={styles.muted}>No comments.</p>
            ) : (
              details.comments.list.map((comment) => (
                <article key={comment.url} className={styles.comment}>
                  <p className={styles.muted}>
                    <strong>{comment.author ?? 'Someone'}</strong> · {githubLink(formatAgo(comment.at), comment.url)}
                  </p>
                  <PullText text={comment.body} url={comment.url} room={room} />
                </article>
              ))
            )}
          </section>

          <Files key={opened} details={details} onReload={reload} />
        </>
      )}
    </Dialog>
  );
}

const CHANGES: Partial<Record<PullFileDTO['status'], string>> = { added: 'New', removed: 'Deleted', renamed: 'Renamed', copied: 'Copied' };

export const FileDiff = memo(function FileDiff({ path, patch, url, room, cut: sent, comments }: { path: string; patch: string; url?: string; room: Room; cut?: boolean; comments?: Comments }) {
  const [{ rows, took, cut, alone }] = useState(() => {
    const start = { ...patchStart(patch, room.left), alone: room.left === PAGE_ROOM };
    room.left -= start.took;
    return start;
  });
  useEffect(
    () => () => {
      room.left += took;
    },
    [],
  );
  const own = comments?.list.filter((c) => c.path === path) ?? [];
  return (
    <>
      <DiffTable
        rows={rows}
        file={path}
        className={styles.diff}
        onPick={
          comments &&
          ((row) => own.some((c) => isAt(c, row)) || comments.save([...written(comments.list), { path, line: row.line!, removed: row.kind === 'removed', text: row.text, note: '' }]))
        }
        under={(row) => {
          const comment = own.find((c) => isAt(c, row));
          return comment && <CommentField comment={comment} {...comments!} />;
        }}
      />
      {comments && <LostComments lost={own.filter((c) => !rows.some((row) => row && isAt(c, row)))} {...comments} />}
      {comments && rows.at(-1)?.cut && <p className={styles.muted}>The last line here is cut, so it takes no comment.</p>}
      {cut && url && (
        <p className={styles.muted}>
          {alone ? 'The rest is on ' : 'The other open files leave no room for the rest. Close one and open this again, or see it on '}
          {githubLink('GitHub', url)}.
        </p>
      )}
      {(cut || sent) && !url && <p className={styles.muted}>{cut && !alone ? 'The other open files leave no room for the rest. Close one and open this again.' : 'This diff is too long to show whole, so it is cut here.'}</p>}
    </>
  );
});

function LoadedFile({ file, url, room }: { file: PullFileDTO; url: string; room: Room }) {
  return (
    <>
      {file.from && (
        <p className={styles.muted}>
          {CHANGES[file.status]} from <code>{file.from}</code>
        </p>
      )}
      {file.patch !== null ? (
        <FileDiff path={file.path} patch={file.patch} url={url} room={room} />
      ) : (
        <p className={styles.muted}>
          {file.additions + file.deletions > 0
            ? 'This diff is too large for GitHub to send. '
            : 'GitHub lists no changed lines: the file is binary or empty, or only its name or mode changed. '}
          {githubLink('See it on GitHub', url)}
        </p>
      )}
    </>
  );
}

export function FileRow({ path, added, removed, tag, starts = false, onOpen, children }: { path: string; added?: number; removed?: number; tag?: ReactNode; starts?: boolean; onOpen: () => void; children: ReactNode }) {
  const [open, setOpen] = useState(starts);
  return (
    <li>
      <Collapsible
        defaultIsOpen={open}
        onOpen={() => {
          setOpen(true);
          onOpen();
        }}
        onClose={() => setOpen(false)}
        trigger={
          <>
            <code className={styles.grow}>{path}</code>
            {tag}
            {added !== undefined && <span className={styles.added}>+{added}</span>}
            {removed !== undefined && <span className={styles.deleted}>−{removed}</span>}
          </>
        }
      >
        {open && children}
      </Collapsible>
    </li>
  );
}

export function Files({ details, onReload }: { details: PullDetailsDTO; onReload: () => void }) {
  const [diff, setDiff] = useState<PullFilesDTO | null>(null);
  const [newest, setNewest] = useState('');
  const [wanted, setWanted] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [room] = useState(() => ({ left: PAGE_ROOM }));
  const url = `${details.url}/files`;
  const files = diff?.files ?? details.files.list;
  const head = diff?.head ?? details.head;
  const moved = head !== details.head || (newest !== '' && newest !== head);
  const more = details.files.total - files.length;

  async function load(count: number) {
    if (busy) return;
    setWanted(count);
    setBusy(true);
    setError('');
    try {
      let got = diff;
      while (!got || (got.next && got.files.length < count)) {
        const page = await api.githubPullFiles(details.repo, details.number, got?.next ?? 1);
        setNewest(page.head);
        if (page.head !== head) return;
        got = { ...page, files: [...(got?.files ?? []), ...page.files] };
        setDiff(got);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const problem =
    !busy &&
    (moved ? (
      <Moved
        onReload={() => {
          setDiff(null);
          setNewest('');
          onReload();
        }}
      />
    ) : (
      error && (
        <div className={styles.actions}>
          <p className={styles.error}>{error}</p>
        </div>
      )
    ));

  return (
    <section className={styles.section}>
      <h3>Files changed · {details.files.total}</h3>
      <ul className={styles.rows}>
        {files.map((file, i) => (
          <FileRow key={`${head} ${file.path}`} path={file.path} added={file.additions} removed={file.deletions} tag={diff?.files[i] && CHANGES[diff.files[i].status]} onOpen={() => !diff && void load(1)}>
            {diff?.files[i] ? (
              <LoadedFile file={diff.files[i]} url={url} room={room} />
            ) : (
              problem ||
              (busy ? (
                <p className={styles.muted}>Loading…</p>
              ) : (
                <button type="button" className="btn btn-secondary sm" onClick={() => void load(1)}>
                  Show the diff
                </button>
              ))
            )}
          </FileRow>
        ))}
      </ul>
      {(diff || wanted > 1) && problem}
      <div className={styles.actions}>
        {more > 0 && diff?.next !== null && (
          <button type="button" className="btn btn-secondary sm" disabled={busy} onClick={() => void load(files.length + 1)}>
            Show more files
          </button>
        )}
        <p className={styles.muted}>
          {more > 0 && `${more} more ${more === 1 ? 'file' : 'files'}. `}
          {githubLink('See the diff on GitHub', url)}
        </p>
      </div>
    </section>
  );
}

export function Checks({ details }: { details: PullDetailsDTO }) {
  const more = details.checksTotal - details.checks.length;
  return (
    <section className={styles.section}>
      <h3>Checks</h3>
      {details.checks.length === 0 ? (
        <p className={styles.muted}>No checks on the newest commit.</p>
      ) : (
        <ul className={styles.rows}>
          {details.checks.map((check, i) => (
            <li key={i}>
              <StatusDot variant={CHECK_DOTS[check.state][0]} label={CHECK_DOTS[check.state][1]} />
              <span className={styles.grow}>{check.name}</span>
              {githubLink('Details', check.url)}
            </li>
          ))}
        </ul>
      )}
      {more > 0 && (
        <p className={styles.muted}>
          {more} more {more === 1 ? 'check is' : 'checks are'} on {githubLink('GitHub', details.url)}.
        </p>
      )}
    </section>
  );
}

const METHODS: Record<MergeMethod, string> = {
  squash: 'Squash and merge',
  merge: 'Create a merge commit',
  rebase: 'Rebase and merge',
};

export function MergeBox({ details, opened = details.head, onReload, onDone }: { details: PullDetailsDTO; opened?: string; onReload: () => void; onDone: () => void }) {
  const moved = details.head !== opened;
  const [method, setMethod] = useState(details.methods[0] ?? 'merge');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function act(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await work();
      onDone();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const stands = details.conflicts ? 'conflicts' : details.autoMergeBy !== null ? 'auto' : details.mergeable ? (details.rollup ?? 'success') : 'held';
  const waits = stands === 'held' && details.autoMerge;
  const many = details.methods.length > 1;
  return (
    <section className={`${styles.section} ${styles.merge}`}>
      {details.draft ? (
        <>
          <p className={styles.muted}>This pull request is still a draft.</p>
          <div className={styles.actions}>
            <button type="button" className="btn btn-primary sm" disabled={busy} onClick={() => void act(() => api.mergePull(details.id, { action: 'ready' }))}>
              Ready for review
            </button>
          </div>
        </>
      ) : details.line !== null ? (
        <>
          <p className={styles.muted}>
            {details.line === 0
              ? `It lands next, once its checks pass on the newest ${details.base}.`
              : `It lands after the ${details.line === 1 ? 'pull request' : `${details.line} pull requests`} ahead of it in the line for ${details.base}.`}
          </p>
          <div className={styles.actions}>
            <button type="button" className="btn btn-secondary sm" disabled={busy} onClick={() => void act(() => api.leaveLine(details.repo, details.number))}>
              Leave the line
            </button>
          </div>
        </>
      ) : (
        <>
          <p className={styles.muted}>
            {
              {
                conflicts: 'It has conflicts. Resolve them on GitHub first.',
                auto: `Auto-merge is on${details.autoMergeBy ? `, by ${details.autoMergeBy}` : ''}. GitHub merges it once its checks and reviews pass.`,
                success: 'Every check and review GitHub requires has passed.',
                failure: 'A check failed. GitHub does not require it and would still merge this.',
                pending: 'A check still runs. GitHub does not require it and would still merge this.',
                held: 'Checks or reviews still hold it. GitHub says which if you merge now.',
              }[stands]
            }
          </p>
          {many && (
            <Select
              label="Merge method"
              isLabelHidden
              size="sm"
              options={details.methods.map((m) => ({ value: m, label: METHODS[m] }))}
              value={method}
              onChange={(m) => setMethod(m as MergeMethod)}
            />
          )}
          {moved && <Moved onReload={onReload} />}
          <div className={styles.actions}>
            {waits && (
              <button type="button" className="btn btn-primary sm" disabled={busy || moved} onClick={() => void act(() => api.mergePull(details.id, { action: 'auto', method, head: opened }))}>
                Merge when ready
              </button>
            )}
            <button type="button" className={`btn ${waits ? 'btn-secondary' : 'btn-primary'} sm`} disabled={busy || moved || details.conflicts} onClick={() => void act(() => api.mergePull(details.id, { action: 'merge', method, head: opened }))}>
              {many ? 'Merge' : METHODS[method]}
            </button>
            {/* A base with GitHub's merge queue tests each merge on it already. */}
            {!details.queue && (
              <button
                type="button"
                className="btn btn-secondary sm"
                disabled={busy || moved || details.conflicts}
                title={`Merges it once its checks pass on the newest ${details.base}, one pull request at a time`}
                onClick={() => void act(() => api.landPull(details.repo, details.number, method, opened))}
              >
                Land
              </button>
            )}
          </div>
        </>
      )}
      {error && <p className={styles.error}>{error}</p>}
    </section>
  );
}

export function ReviewBox({
  details,
  opened = details.head,
  own,
  body,
  onBodyChange,
  onCancel,
  onReload,
  onDone,
}: {
  details: PullDetailsDTO;
  opened?: string;
  own: boolean;
  body: string;
  onBodyChange: (value: string) => void;
  onCancel: () => void;
  onReload: () => void;
  onDone: () => void;
}) {
  const [event, setEvent] = useState<ReviewEvent>(own ? 'comment' : 'approve');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);

  useEffect(() => {
    if (own && event !== 'comment') setEvent('comment');
  }, [own, event]);

  useEffect(() => {
    setStale(false);
    setError('');
  }, [details.head]);

  const needsText = event !== 'approve';
  const moved = details.head !== opened;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || moved || (needsText && !body.trim())) return;
    setBusy(true);
    setError('');
    setStale(false);
    try {
      await api.reviewPull(details.repo, details.number, { event, body, head: opened });
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setStale(err instanceof ApiError && err.code === 'head_moved');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={`${styles.section} ${styles.merge}`} onSubmit={(e) => void submit(e)}>
      {own ? (
        <p className={styles.muted}>You can only comment on your own pull request.</p>
      ) : (
        <RadioList label="Review" value={event} disabled={busy} onChange={(v) => setEvent(v as ReviewEvent)}>
          <RadioListItem value="approve" label="Approve" />
          <RadioListItem value="comment" label="Comment" />
          <RadioListItem value="request_changes" label="Request changes" />
        </RadioList>
      )}
      <TextArea
        label={needsText ? 'Comment' : 'Comment (optional)'}
        value={body}
        onChange={onBodyChange}
        disabled={busy}
        rows={3}
        placeholder={needsText ? 'Leave a comment…' : 'Optional comment…'}
        data-autofocus
      />
      <div className={styles.actions}>
        <button type="submit" className="btn btn-primary sm" disabled={busy || moved || (needsText && !body.trim())}>
          {busy ? 'Sending…' : own ? 'Comment' : 'Submit review'}
        </button>
        <button type="button" className="btn btn-secondary sm" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
      {moved && <Moved onReload={onReload} />}
      {error && !moved && (
        <div className={styles.actions}>
          <p className={styles.error}>{error}</p>
          {stale && (
            <button type="button" className="btn btn-secondary sm" disabled={busy} onClick={onReload}>
              Load again
            </button>
          )}
        </div>
      )}
    </form>
  );
}
