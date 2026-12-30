import { Badge } from '../ui/Badge';
import type { PullCardDTO, PullChecks, PullReview } from '../../../shared/types';

export type Tone = 'ok' | 'danger' | 'warn' | 'info' | 'muted';

const VARIANT = { ok: 'success', danger: 'error', warn: 'warning', info: 'info', muted: 'neutral' } as const;

export const Tag = ({ tone, children }: { tone: Tone; children: string }) => (
  <Badge variant={VARIANT[tone]} label={children} />
);

export const CHECKS: Record<NonNullable<PullChecks>, [Tone, string]> = {
  success: ['ok', 'Checks passed'],
  failure: ['danger', 'Checks failed'],
  pending: ['warn', 'Checks running'],
};

export const REVIEWS: Record<NonNullable<PullReview>, [Tone, string]> = {
  approved: ['ok', 'Approved'],
  changes_requested: ['danger', 'Changes requested'],
  review_required: ['muted', 'Review required'],
};

export function PullTags({ pull }: { pull: Pick<PullCardDTO, 'draft' | 'checks' | 'review' | 'conflicts'> }) {
  const checks = pull.checks && CHECKS[pull.checks];
  const review = pull.review && REVIEWS[pull.review];
  return (
    <>
      {pull.draft && <Tag tone="muted">Draft</Tag>}
      {checks && <Tag tone={checks[0]}>{checks[1]}</Tag>}
      {review && <Tag tone={review[0]}>{review[1]}</Tag>}
      {pull.conflicts && <Tag tone="danger">Conflicts</Tag>}
    </>
  );
}
