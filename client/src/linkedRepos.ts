import { useEffect, useState } from 'react';
import type { ProjectReposDTO } from '../../shared/types';
import { api } from './api';

type LinkedRepos = Pick<ProjectReposDTO, 'configured'> & { repos: string[] };

export function useLinkedRepos(projectIds: number[]) {
  const [linked, setLinked] = useState<Record<number, LinkedRepos>>({});
  const key = projectIds.join();
  useEffect(() => {
    let live = true;
    for (const id of key.split(',').filter(Boolean).map(Number)) {
      api.projectRepos(id).then(
        (view) => live && setLinked((was) => ({ ...was, [id]: { configured: view.configured, repos: view.repos.map((r) => r.repo) } })),
        () => undefined,
      );
    }
    return () => {
      live = false;
    };
  }, [key]);
  return linked;
}

export function linkedPulls<T extends { repo: string }>(pulls: T[], linked: LinkedRepos | undefined): T[] {
  if (!linked) return [];
  if (!linked.configured) return pulls;
  const repos = new Set(linked.repos.map((r) => r.toLowerCase()));
  return pulls.filter((p) => repos.has(p.repo.toLowerCase()));
}
