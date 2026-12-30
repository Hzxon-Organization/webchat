import { LIMITS, type CardNoteDTO, type PullCardDTO, type PullRequestDTO } from '../../../shared/types';
import { sendContent } from './core';

export function sharePull(conversationId: number, pull: PullRequestDTO) {
  const card: PullCardDTO = {
    repo: pull.repo,
    number: pull.number,
    title: pull.title,
    url: pull.url,
    draft: pull.draft,
    review: pull.review,
    checks: pull.checks,
    conflicts: pull.conflicts,
  };
  if (pull.reviewers) card.reviewers = pull.reviewers.slice(0, LIMITS.pullPeople);
  if (pull.assignees) card.assignees = pull.assignees.slice(0, LIMITS.pullPeople);
  const lines = [`Pull request ${card.repo}#${card.number}: ${card.title}`];
  if (card.reviewers?.length) lines.push(`Reviewers: ${card.reviewers.map((name) => `@${name}`).join(', ')}`);
  lines.push(card.url);
  return sendContent(conversationId, { text: lines.join('\n'), pull: card }, false);
}

export function sendCardNote(conversationId: number, card: CardNoteDTO, text: string) {
  return sendContent(conversationId, { text, card }, false);
}
