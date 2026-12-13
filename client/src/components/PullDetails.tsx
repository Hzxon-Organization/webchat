import { useEffect, useState } from 'react';
import type { MergeMethod, PullCheckDTO, PullDetailsDTO } from '../../../shared/types';
import { api } from '../api';
import { refreshGithub } from '../github';
import { Select } from '../ui/Select';
import { Dialog } from '../ui/Dialog';
import { StatusDot } from '../ui/StatusDot';
import { formatAgo } from './format';
import { Markdown } from './Markdown';
import { PullTags, RUN_TAGS, Tag } from './PullTags';
import type { PullRef } from '../store';
import styles from './PullDetails.module.css';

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

/**
 * A pull request as its page on GitHub shows it, loaded each time it opens with the viewer's token,
 * which stays on the server (R-096). The line-by-line diff stays on GitHub.
 */
export function PullDetails({ pull, onClose, peek }: { pull: PullRef; onClose: () => void; peek?: () => void }) {
  const [details, setDetails] = useState<PullDetailsDTO | null>(null);
  const [error, setError] = useState('');
  // A merge box's answer loads the pull request again.
  const [loads, setLoads] = useState(0);
  useEffect(() => {
    let live = true;
    setError('');
    api.githubPull(pull.repo, pull.number).then(
      (found) => live && setDetails(found),
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, [pull.repo, pull.number, loads]);
  // The landing line moves on the server, so the details load again while it waits in one (R-112).
  useEffect(() => {
    if (details?.line == null) return;
    const timer = setTimeout(() => setLoads((n) => n + 1), 20_000);
    return () => clearTimeout(timer);
  }, [details]);

  const githubLink = (label: string, href: string | null) =>
    href && (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {label}
      </a>
    );
  return (
    <Dialog title={details ? `${details.title} #${details.number}` : `${pull.repo}#${pull.number}`} onClose={onClose} width={760} maxHeight="min(860px, 90dvh)" phoneFullscreen>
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
            {peek && (
              <button type="button" className="btn btn-secondary sm" onClick={peek}>
                Open the card
              </button>
            )}
            {githubLink('Open on GitHub', details.url)}
          </div>

          {details.state === 'open' && (
            <MergeBox
              details={details}
              onDone={() => {
                setLoads((n) => n + 1);
                void refreshGithub(true);
              }}
            />
          )}

          <section className={styles.section}>
            <h3>Description</h3>
            {details.body.trim() ? <Markdown text={details.body} /> : <p className={styles.muted}>No description.</p>}
          </section>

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
          </section>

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
                  <Markdown text={comment.body} />
                </article>
              ))
            )}
          </section>

          <section className={styles.section}>
            <h3>Files changed · {details.files.total}</h3>
            <ul className={styles.rows}>
              {details.files.list.map((file) => (
                <li key={file.path}>
                  <code className={styles.grow}>{file.path}</code>
                  <span className={styles.added}>+{file.additions}</span>
                  <span className={styles.deleted}>−{file.deletions}</span>
                </li>
              ))}
            </ul>
            <p className={styles.muted}>
              {details.files.total > details.files.list.length && `${details.files.total - details.files.list.length} more files. `}
              {githubLink('See the diff on GitHub', `${details.url}/files`)}
            </p>
          </section>
        </>
      )}
    </Dialog>
  );
}

const METHODS: Record<MergeMethod, string> = {
  squash: 'Squash and merge',
  merge: 'Create a merge commit',
  rebase: 'Rebase and merge',
};

/**
 * GitHub's merge box, acting as the viewer with their own token, so GitHub's branch rules decide
 * and its refusal shows as it is (R-097). Land sends it to the server's landing line instead, where
 * it merges once its checks pass on the newest base (R-112). The card moves to Done on the agent's
 * merged report.
 */
function MergeBox({ details, onDone }: { details: PullDetailsDTO; onDone: () => void }) {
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
  const stands = details.conflicts ? 'conflicts' : details.autoMergeBy !== null ? 'auto' : details.mergeable ? 'clear' : 'held';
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
                clear: 'Every check and review GitHub requires has passed.',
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
          <div className={styles.actions}>
            {waits && (
              <button type="button" className="btn btn-primary sm" disabled={busy} onClick={() => void act(() => api.mergePull(details.id, { action: 'auto', method }))}>
                Merge when ready
              </button>
            )}
            <button type="button" className={`btn ${waits ? 'btn-secondary' : 'btn-primary'} sm`} disabled={busy || details.conflicts} onClick={() => void act(() => api.mergePull(details.id, { action: 'merge', method }))}>
              {many ? 'Merge' : METHODS[method]}
            </button>
            {/* A base with GitHub's merge queue tests each merge on it already. */}
            {!details.queue && (
              <button
                type="button"
                className="btn btn-secondary sm"
                disabled={busy || details.conflicts}
                title={`Merges it once its checks pass on the newest ${details.base}, one pull request at a time`}
                onClick={() => void act(() => api.landPull(details.repo, details.number, method))}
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
