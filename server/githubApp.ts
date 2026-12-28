import crypto from 'node:crypto';
import { safeEqual } from './auth.js';
import type { Config } from './config.js';
import type { Db, GithubRepoGrant } from './db.js';
import { GithubError, REST_API_VERSION } from './github.js';

const PER_PAGE = 100;
const MAX_PAGES = 100;

interface Webhook {
  action?: string;
  installation?: { id?: number };
  repository?: { id?: number; full_name?: string };
  repositories_removed?: Array<{ id?: number }>;
}

function readLinkCookie(cookie: string | undefined) {
  const [userId, projectId, state, verifier] = (cookie ?? '').split('.');
  return { userId: Number(userId), projectId: Number(projectId), state, verifier };
}

export type GithubApp = ReturnType<typeof createGithubApp>;

export function createGithubApp(db: Db, config: Config) {
  const {
    githubAppSlug: slug,
    githubAppClientId: clientId,
    githubAppClientSecret: clientSecret,
    githubWebhookSecret: webhookSecret,
  } = config;
  const configured = Boolean(slug && clientId && clientSecret && webhookSecret);

  async function rest<T>(token: string, path: string): Promise<T> {
    const res = await fetch(`${config.githubApiUrl}${path}`, {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'user-agent': 'WebChat',
        'x-github-api-version': REST_API_VERSION,
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new GithubError(`GitHub answered ${res.status}.`);
    return (await res.json()) as T;
  }

  async function everyPage<T>(token: string, path: string, name: string) {
    const all: T[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const items = (await rest<Record<string, T[]>>(token, `${path}?per_page=${PER_PAGE}&page=${page}`))[name]!;
      all.push(...items);
      if (items.length < PER_PAGE) break;
    }
    return all;
  }

  async function linkableRepos(token: string): Promise<{ grants: GithubRepoGrant[]; leftOut: boolean }> {
    const grants: GithubRepoGrant[] = [];
    let leftOut = false;
    for (const installation of await everyPage<{ id: number }>(token, '/user/installations', 'installations')) {
      const repositories = await everyPage<{ id: number; full_name: string; permissions?: { admin?: boolean; maintain?: boolean } }>(token, `/user/installations/${installation.id}/repositories`, 'repositories');
      for (const { id, full_name, permissions } of repositories) {
        if (permissions?.admin || permissions?.maintain) grants.push({ repoId: id, repo: full_name, installationId: installation.id });
        else leftOut = true;
      }
    }
    return { grants, leftOut };
  }

  async function revoke(token: string) {
    const res = await fetch(`${config.githubApiUrl}/applications/${encodeURIComponent(clientId!)}/token`, {
      method: 'DELETE',
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
        'content-type': 'application/json',
        'user-agent': 'WebChat',
        'x-github-api-version': REST_API_VERSION,
      },
      body: JSON.stringify({ access_token: token }),
      signal: AbortSignal.timeout(10_000),
    }).catch((error: unknown) => {
      config.logger.warn(`Could not revoke a GitHub App token: ${String(error)}`);
      return null;
    });
    if (res && !res.ok && res.status !== 404) config.logger.warn(`Could not revoke a GitHub App token (${res.status}).`);
  }

  async function handle(event: string | undefined, payload: unknown) {
    const { action, installation, repository, repositories_removed: removed } = payload as Webhook;
    // Every pull request event carries the repository's current name, so a renamed one keeps its link.
    if (event === 'pull_request' && typeof repository?.id === 'number' && typeof repository.full_name === 'string') {
      await db.renameGithubRepo(repository.id, repository.full_name);
    }
    if (typeof installation?.id !== 'number') return;
    if (event === 'installation' && (action === 'deleted' || action === 'suspend')) await db.dropGithubInstallation(installation.id);
    if (event === 'installation_repositories' && action === 'removed') {
      await db.dropGithubInstallation(
        installation.id,
        (removed ?? []).flatMap((r) => (typeof r.id === 'number' ? [r.id] : [])),
      );
    }
  }

  return {
    configured,

    installUrl: configured ? new URL(`/apps/${encodeURIComponent(slug!)}/installations/new`, config.githubOauthUrl).toString() : null,

    projectOf(cookie: string | undefined, userId: number): number | null {
      const link = readLinkCookie(cookie);
      return link.userId === userId && Number.isInteger(link.projectId) && link.projectId > 0 ? link.projectId : null;
    },

    installCookie: (userId: number, projectId: number) => `${userId}.${projectId}`,

    beginLink(userId: number, projectId: number, redirectUri: string): { url: string; cookie: string } {
      const state = crypto.randomBytes(24).toString('base64url');
      const verifier = crypto.randomBytes(32).toString('base64url');
      const url = new URL('/login/oauth/authorize', config.githubOauthUrl);
      url.search = new URLSearchParams({
        client_id: clientId!,
        redirect_uri: redirectUri,
        state,
        allow_signup: 'false',
        code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
      }).toString();
      return { url: url.toString(), cookie: [userId, projectId, state, verifier].join('.') };
    },

    async completeLink(userId: number, cookie: string | undefined, state: string, code: string, redirectUri: string) {
      const link = readLinkCookie(cookie);
      if (link.userId !== userId || !link.state || !link.verifier || !state || !safeEqual(link.state, state)) {
        throw new GithubError('The GitHub sign-in expired or was started in another browser. Try again.');
      }
      const res = await fetch(new URL('/login/oauth/access_token', config.githubOauthUrl), {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'WebChat' },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: redirectUri,
          code_verifier: link.verifier,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      // GitHub reports a bad code in the body, not always with an error status.
      const data = (await res.json().catch(() => ({}))) as { access_token?: string; error?: string };
      if (!res.ok || !data.access_token) throw new GithubError(`GitHub refused the sign-in (${data.error ?? res.status}).`);
      try {
        const { grants, leftOut } = await linkableRepos(data.access_token);
        await db.saveGithubGrants(userId, grants);
        return leftOut;
      } finally {
        await revoke(data.access_token);
      }
    },

    async receive(
      headers: { signature: string | undefined; event: string | undefined; delivery: string | undefined },
      body: Buffer,
    ): Promise<boolean> {
      const expected = `sha256=${crypto.createHmac('sha256', webhookSecret!).update(body).digest('hex')}`;
      if (!headers.signature || !safeEqual(headers.signature, expected)) return false;
      let payload: unknown;
      try {
        payload = JSON.parse(body.toString('utf8'));
      } catch {
        return true;
      }
      const delivery = headers.delivery?.slice(0, 100);
      if (delivery && !(await db.claimGithubDelivery(delivery))) return true;
      try {
        await handle(headers.event, payload);
        return true;
      } catch (error) {
        if (delivery) await db.releaseGithubDelivery(delivery);
        throw error;
      }
    },
  };
}
