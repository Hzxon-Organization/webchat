// Finds a merged pull request that reverts a run's merged one, so the owner's page can reopen the
// card (K-80). GitHub's Revert button writes `Reverts owner/repo#7`; `git revert` writes
// `This reverts commit <sha>`, and a squash merge's sha is the pull request's `mergeCommit`.

/** Whether a pull request's body reverts pull request `number` of `repo`, merged as commit `oid`. */
export function reverts(body: string, repo: string, number: number, oid?: string) {
  const named = [...body.matchAll(/\bReverts\s+(?:([\w.-]+\/[\w.-]+))?#(\d+)\b/gi)].some((m) => Number(m[2]) === number && (!m[1] || m[1].toLowerCase() === repo.toLowerCase()));
  const shas = [...body.matchAll(/\bThis reverts commit ([0-9a-f]{7,40})\b/gi)].map((m) => m[1]!.toLowerCase());
  return named || (!!oid && shas.some((sha) => oid.toLowerCase().startsWith(sha)));
}
