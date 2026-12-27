import type { Router } from 'express';
import { type Request, type Response } from 'express';
import { parseCookies, safeEqual } from '../auth.js';
import { GithubError } from '../github.js';
import { ringUrgent } from '../notify.js';
import {
  MERGE_METHODS,
  REVIEW_EVENTS,
  isRepoName,
  type GithubDTO,
  type MergeMethod,
  type MergePullInput,
  type OpenPullInput,
  type ReviewEvent,
} from '../../shared/types.js';

async function asGithubError<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof GithubError) throw new HttpError(502, error.message);
    throw error;
  }
}
import { GITHUB_APP_COOKIE, GITHUB_STATE_COOKIE, HttpError, currentUser, positiveInt, queryOf } from './helpers.js';
import type { Context } from './context.js';

export function githubRoutes(router: Router, { db, push, github, githubApp, land, config, sessionOf, requireAuth, ownsProject }: Context) {
  const githubCallbackUrl = (req: Request) =>
    config.githubCallbackUrl ?? `${req.protocol}://${req.get('host')}/api/github/callback`;

  const githubView = async (userId: number): Promise<GithubDTO> => ({
    ...(await github.view(userId)),
    appConfigured: githubApp.configured,
  });

  router.get('/github', requireAuth, async (req, res) => {
    const me = currentUser(res);
    await github.refresh(me.id, queryOf(req).get('refresh') === '1');
    res.json(await githubView(me.id));
  });

  router.get('/github/connect', async (req, res) => {
    const { user } = await sessionOf(req);
    if (!user || !github.configured) return res.redirect(303, '/?github=error');
    if (!(await db.takeRateLimit(`github:${user.id}`, 10, 15 * 60_000))) return res.redirect(303, '/?github=error');
    const { url, cookie } = github.beginConnect(user.id, githubCallbackUrl(req));
    res.cookie(GITHUB_STATE_COOKIE, cookie, {
      httpOnly: true,
      // Lax still sends it when GitHub redirects back, since that is a top-level page load.
      sameSite: 'lax',
      secure: req.secure,
      maxAge: 10 * 60_000,
      path: '/api/github',
    });
    res.redirect(303, url);
  });

  router.get('/github/callback', async (req, res) => {
    const { user } = await sessionOf(req);
    const cookie = parseCookies(req.headers.cookie)[GITHUB_STATE_COOKIE];
    const query = queryOf(req);
    res.clearCookie(GITHUB_STATE_COOKIE, { path: '/api/github' });
    if (!user || !github.configured) return res.redirect(303, '/?github=error');
    const oauthError = query.get('error');
    if (oauthError) return res.redirect(303, `/?github=${oauthError === 'access_denied' ? 'denied' : 'error'}`);
    try {
      await github.completeConnect(
        user.id,
        cookie,
        query.get('state') ?? '',
        query.get('code') ?? '',
        githubCallbackUrl(req),
      );
    } catch (error) {
      if (error instanceof GithubError) config.logger.warn(`GitHub connect failed for user ${user.id}: ${error.message}`);
      else config.logger.error('GitHub connect failed', error);
      return res.redirect(303, '/?github=error');
    }
    res.redirect(303, '/?github=connected');
  });

  router.patch('/github', requireAuth, async (req, res) => {
    const me = currentUser(res);
    const notify = (req.body as { notify?: unknown } | undefined)?.notify;
    if (typeof notify !== 'boolean') throw new HttpError(400, 'notify must be true or false.');
    await github.setNotify(me.id, notify);
    res.json(await githubView(me.id));
  });

  router.get('/github/branches', requireAuth, async (_req, res) => {
    const me = currentUser(res);
    res.json(await asGithubError(() => github.branches(me.id)));
  });

  router.post('/github/pulls', requireAuth, async (req, res) => {
    const me = currentUser(res);
    const { repo, base, branch, title } = (req.body ?? {}) as Partial<OpenPullInput>;
    if (typeof repo !== 'string' || !isRepoName(repo)) throw new HttpError(400, 'Name the repository as owner/name.');
    const isBranch = (name: unknown): name is string => typeof name === 'string' && name.length > 0 && name.length <= 250;
    if (!isBranch(branch) || !isBranch(base)) throw new HttpError(400, 'Name the branch and the branch it merges into.');
    if (typeof title !== 'string' || !title.trim() || title.length > 256) throw new HttpError(400, 'Give it a title of at most 256 characters.');
    if (!(await db.takeRateLimit(`github-pull:${me.id}`, 20, 15 * 60_000))) {
      throw new HttpError(429, 'You opened many pull requests just now. Try again in a few minutes.');
    }
    res.json(await asGithubError(() => github.openPull(me.id, { repo, base, branch, title: title.trim() })));
  });

  const repoOf = ({ params }: Request) => {
    const repo = `${params.owner}/${params.name}`;
    if (!isRepoName(repo)) throw new HttpError(400, 'Name the repository as owner/name.');
    return repo;
  };
  const pullOf = (req: Request) => ({ repo: repoOf(req), number: positiveInt(req.params.number, 'Pull request number') });

  const headOf = (req: Request, action = 'merge') => {
    const head: unknown = req.body?.head;
    if (typeof head !== 'string' || !/^[0-9a-f]{40,64}$/.test(head)) {
      throw new HttpError(400, `Reload WebChat, then try again: a ${action} names the commit you saw.`);
    }
    return head;
  };

  router.get('/github/pulls/:owner/:name', requireAuth, async (req, res) => {
    const me = currentUser(res);
    const repo = repoOf(req);
    res.json(await asGithubError(() => github.finishedPulls(me.id, repo, queryOf(req).get('after'))));
  });

  router.get('/github/pulls/:owner/:name/:number', requireAuth, async (req, res) => {
    const me = currentUser(res);
    const { repo, number } = pullOf(req);
    res.json(await asGithubError(() => github.pull(me.id, repo, number)));
  });

  router.get('/github/pulls/:owner/:name/:number/files', requireAuth, async (req, res) => {
    const me = currentUser(res);
    const { repo, number } = pullOf(req);
    const page = positiveInt(queryOf(req).get('page'), 'Page');
    if (!(await db.takeRateLimit(`github-files:${me.id}`, 60, 15 * 60_000))) {
      throw new HttpError(429, 'You opened many diffs just now. Try again in a few minutes.');
    }
    res.json(await asGithubError(() => github.pullFiles(me.id, repo, number, page)));
  });

  router.post('/github/pulls/:owner/:name/:number/review', requireAuth, async (req, res) => {
    const me = currentUser(res);
    const { repo, number } = pullOf(req);
    const { event, body } = (req.body ?? {}) as { event?: ReviewEvent; body?: unknown };
    if (!REVIEW_EVENTS.includes(event!)) throw new HttpError(400, 'Say approve, comment or request_changes.');
    if (typeof body !== 'string' || body.length > 65_536) throw new HttpError(400, 'Keep the review comment within 65,536 characters.');
    const trimmed = body.trim();
    if (event !== 'approve' && !trimmed) throw new HttpError(400, 'Write a comment for this review.');
    const head = headOf(req, 'review');
    if (!(await db.takeRateLimit(`github-review:${me.id}`, 20, 15 * 60_000))) {
      throw new HttpError(429, 'You sent many reviews just now. Try again in a few minutes.');
    }
    const refusal = await asGithubError(() => github.reviewPull(me.id, repo, number, { event: event!, body: trimmed, head }));
    if (refusal) throw new HttpError(409, refusal, 'head_moved');
    res.status(204).end();
  });

  router.post('/github/pulls/:owner/:name/:number/land', requireAuth, async (req, res) => {
    const me = currentUser(res);
    const { repo, number } = pullOf(req);
    const { method } = (req.body ?? {}) as { method?: MergeMethod };
    if (!MERGE_METHODS.includes(method!)) throw new HttpError(400, 'Say squash, merge or rebase.');
    const head = headOf(req);
    if (!(await db.takeRateLimit(`github-merge:${me.id}`, 20, 15 * 60_000))) {
      throw new HttpError(429, 'You merged many pull requests just now. Try again in a few minutes.');
    }
    const refusal = await asGithubError(() => land.join(me.id, repo, number, method!, head));
    if (refusal) throw new HttpError(409, refusal);
    res.status(204).end();
  });

  router.delete('/github/pulls/:owner/:name/:number/land', requireAuth, async (req, res) => {
    const me = currentUser(res);
    const { repo, number } = pullOf(req);
    await asGithubError(() => land.leave(me.id, repo, number));
    res.status(204).end();
  });

  router.post('/github/merge', requireAuth, async (req, res) => {
    const me = currentUser(res);
    const { id, action, method } = (req.body ?? {}) as { id?: unknown; action?: unknown; method?: MergeMethod };
    if (typeof id !== 'string' || !/^[\w=-]{1,100}$/.test(id)) throw new HttpError(400, 'Name the pull request by its GitHub id.');
    if (action !== 'ready' && action !== 'merge' && action !== 'auto') throw new HttpError(400, 'Say ready, merge or auto.');
    if (action !== 'ready' && !MERGE_METHODS.includes(method!)) throw new HttpError(400, 'Say squash, merge or rebase.');
    const input: MergePullInput = action === 'ready' ? { action } : { action, method: method!, head: headOf(req) };
    if (!(await db.takeRateLimit(`github-merge:${me.id}`, 20, 15 * 60_000))) {
      throw new HttpError(429, 'You merged many pull requests just now. Try again in a few minutes.');
    }
    await asGithubError(() => github.mergePull(me.id, id, input));
    res.status(204).end();
  });

  router.delete('/github', requireAuth, async (_req, res) => {
    const me = currentUser(res);
    await github.disconnect(me.id);
    res.json(await githubView(me.id));
  });

  const requireScheduler = async (req: Request) => {
    const authorization = req.get('authorization') ?? '';
    if (!config.cronSecret || !safeEqual(authorization, `Bearer ${config.cronSecret}`)) {
      throw new HttpError(401, 'Send the CRON_SECRET as a bearer token.');
    }
  };

  router.get('/github/poll', async (req, res) => {
    await requireScheduler(req);
    res.json({ polled: await github.pollAll() });
  });

  router.get('/urgent/ring', async (req, res) => {
    await requireScheduler(req);
    res.json({ rang: await ringUrgent(db, push) });
  });

  const githubAppCallbackUrl = (req: Request) =>
    config.githubAppCallbackUrl ?? `${req.protocol}://${req.get('host')}/api/github/app/callback`;

  const githubAppCookie = (req: Request) => ({
    httpOnly: true,
    // Lax still sends it when GitHub redirects back, since that is a top-level page load.
    sameSite: 'lax' as const,
    secure: req.secure,
    maxAge: 15 * 60_000,
    path: '/api/github',
  });

  const backToRepos = (res: Response, projectId: number | null, result: 'repos' | 'repos-left-out' | 'repos-denied' | 'repos-error') =>
    res.redirect(303, projectId ? `/?github=${result}&project=${projectId}` : `/?github=${result}`);

  router.get('/github/app/install', async (req, res) => {
    const { user } = await sessionOf(req);
    const projectId = Number(queryOf(req).get('project'));
    if (!user || !githubApp.configured || !(await ownsProject(projectId, user.id))) return backToRepos(res, null, 'repos-error');
    res.cookie(GITHUB_APP_COOKIE, githubApp.installCookie(user.id, projectId), githubAppCookie(req));
    res.redirect(303, githubApp.installUrl!);
  });

  router.get('/github/app/setup', async (req, res) => {
    const { user } = await sessionOf(req);
    const projectId = user ? githubApp.projectOf(parseCookies(req.headers.cookie)[GITHUB_APP_COOKIE], user.id) : null;
    if (!projectId) return res.redirect(303, '/');
    res.redirect(303, `/api/github/app/link?project=${projectId}`);
  });

  router.get('/github/app/link', async (req, res) => {
    const { user } = await sessionOf(req);
    const projectId = Number(queryOf(req).get('project'));
    if (!user || !githubApp.configured || !(await ownsProject(projectId, user.id))) return backToRepos(res, null, 'repos-error');
    if (!(await db.takeRateLimit(`github-app:${user.id}`, 10, 15 * 60_000))) return backToRepos(res, projectId, 'repos-error');
    const { url, cookie } = githubApp.beginLink(user.id, projectId, githubAppCallbackUrl(req));
    res.cookie(GITHUB_APP_COOKIE, cookie, githubAppCookie(req));
    res.redirect(303, url);
  });

  router.get('/github/app/callback', async (req, res) => {
    const { user } = await sessionOf(req);
    const cookie = parseCookies(req.headers.cookie)[GITHUB_APP_COOKIE];
    const query = queryOf(req);
    res.clearCookie(GITHUB_APP_COOKIE, { path: '/api/github' });
    const projectId = user ? githubApp.projectOf(cookie, user.id) : null;
    if (!user || !githubApp.configured || !projectId) return backToRepos(res, null, 'repos-error');
    const oauthError = query.get('error');
    if (oauthError) return backToRepos(res, projectId, oauthError === 'access_denied' ? 'repos-denied' : 'repos-error');
    let leftOut: boolean;
    try {
      leftOut = await githubApp.completeLink(user.id, cookie, query.get('state') ?? '', query.get('code') ?? '', githubAppCallbackUrl(req));
    } catch (error) {
      if (error instanceof GithubError) config.logger.warn(`GitHub App sign-in failed for user ${user.id}: ${error.message}`);
      else config.logger.error('GitHub App sign-in failed', error);
      return backToRepos(res, projectId, 'repos-error');
    }
    backToRepos(res, projectId, leftOut ? 'repos-left-out' : 'repos');
  });

  router.post('/github/webhook', async (req, res) => {
    if (!githubApp.configured) throw new HttpError(404, 'Not found.');
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const signed = await githubApp.receive(
      { signature: req.get('x-hub-signature-256'), event: req.get('x-github-event'), delivery: req.get('x-github-delivery') },
      body,
    );
    if (!signed) throw new HttpError(401, 'The signature does not match.');
    res.status(202).end();
  });
}
