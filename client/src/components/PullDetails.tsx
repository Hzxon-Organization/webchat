import { useEffect, useState } from 'react';
import type { PullCheckDTO, PullDetailsDTO } from '../../../shared/types';
import { api } from '../api';
import { Dialog } from '../ui/Dialog';
import { StatusDot } from '../ui/StatusDot';
import { formatAgo } from './format';
import { Markdown } from './Markdown';
import { PullTags, Tag } from './PullTags';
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
export function PullDetails({ pull, onClose, peek }: { pull: string; onClose: () => void; peek?: () => void }) {
  const [details, setDetails] = useState<PullDetailsDTO | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const [, repo, number] = /^(.+)#(\d+)$/.exec(pull)!;
    let live = true;
    setDetails(null);
    setError('');
    api.githubPull(repo!, Number(number)).then(
      (found) => live && setDetails(found),
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, [pull]);

  const githubLink = (label: string, href: string | null) =>
    href && (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {label}
      </a>
    );
  return (
    <Dialog title={details ? `${details.title} #${details.number}` : pull} onClose={onClose} width={760} maxHeight="min(860px, 90dvh)" phoneFullscreen>
      {error && <p className={styles.muted}>{error}</p>}
      {!details && !error && <p className={styles.muted}>Loading…</p>}
      {details && (
        <>
          <div className={styles.tags}>
            {details.state === 'merged' ? <Tag tone="info">Merged</Tag> : details.state === 'closed' ? <Tag tone="muted">Closed</Tag> : <Tag tone="ok">Open</Tag>}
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
