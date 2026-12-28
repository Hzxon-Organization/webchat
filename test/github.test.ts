import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { inspect } from 'node:util';
import ece from 'http_ece';
import { backgroundDone } from '../server/api/helpers.ts';
import type { WebChatApp } from '../server/app.ts';
import { newSessionToken } from '../server/auth.ts';
import type { Config } from '../server/config.ts';
import { comparePulls } from '../server/github.ts';
import type {
  BranchChoiceDTO,
  PullDetailsDTO,
  GithubDTO,
  MessageDTO,
  ProjectReposDTO,
  PullFilesDTO,
  PullListsDTO,
  PullPageDTO,
  PullRequestDTO,
  PushPayload,
} from '../shared/types.ts';
import { createTestApp } from './database.ts';

const CLIENT_ID = 'Iv1.test-client';
const CLIENT_SECRET = 'test-client-secret';
const CRON_SECRET = 'test-cron-secret';
const TOKEN = 'gho_test_access_token';
const APP_SLUG = 'webchat-test';
const APP_CLIENT_ID = 'Iv23.test-app';
const APP_CLIENT_SECRET = 'test-app-secret';
const APP_TOKEN = 'ghu_test_app_token';
const WEBHOOK_SECRET = 'test-webhook-secret';

interface SitePull {
  id: string;
  changes: string[];
  checks: 'pending' | 'done' | 'none';
  state: 'OPEN' | 'MERGED';
  fork?: boolean;
  /** What GitHub says of its checks, instead of the one check that `checks` describes. */
  rollup?: { state: string; contexts: object[] };
}

const run = (name: string, conclusion: string | null) => ({ __typename: 'CheckRun', name, status: conclusion ? 'COMPLETED' : 'IN_PROGRESS', conclusion, detailsUrl: null });
const oidOf = (changes: string[]) => crypto.createHash('sha1').update(changes.join()).digest('hex');

interface FakePull {
  id: string;
  number: number;
  title: string;
  author: string;
  review?: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | null;
  checks?: 'SUCCESS' | 'FAILURE' | 'PENDING' | null;
  conflicting?: boolean | null;
  commenters?: string[];
  reviews?: Array<{ state: 'APPROVED' | 'COMMENTED'; login: string }>;
  repo?: string;
  draft?: boolean;
  reviewers?: string[];
  teams?: string[];
  hiddenReviewer?: boolean;
  assignees?: string[];
  state?: 'OPEN' | 'MERGED' | 'CLOSED';
}

async function startFakeGithub() {
  const state = {
    appChallenge: '',
    installations: [
      {
        id: 77,
        repos: [
          { id: 9001, full_name: 'Acme/App', permissions: { admin: true, maintain: true, push: true, triage: true, pull: true } },
          { id: 9002, full_name: 'acme/site', permissions: { admin: false, maintain: true, push: true, triage: true, pull: true } },
        ],
      },
    ],
    appRevoked: [] as string[],
    validToken: TOKEN,
    challenge: '',
    reviewRequested: [] as FakePull[],
    authored: [] as FakePull[],
    restricted: [] as string[],
    unseen: [] as string[],
    slow: [] as string[],
    team: [] as FakePull[],
    endings: new Map<string, { state: 'OPEN' | 'CLOSED' | 'MERGED'; mergedBy?: string }>(),
    searches: [] as string[],
    revoked: [] as Array<{ authorization: string | undefined; body: unknown }>,
    opened: [] as unknown[],
    mutations: [] as Array<{ field: string; variables: unknown }>,
    trouble: undefined as { status: number; headers?: Record<string, string>; body: object } | undefined,
    refuseMerge: '',
    refuseReview: '',
    pull21Head: 'c'.repeat(40),
    pull21Files: [] as object[],
    whileListing: () => {},
    site: { main: ['base'], pulls: new Map<number, SitePull>(), beforeMerge: () => {} },
  };

  /** GitHub sends only the last ones a query asks for, oldest first, beside the count of all. */
  const lastOf = (query: string, field: string, logins: string[]) => {
    const last = new RegExp(`\\b${field}\\(last: (\\d+)`).exec(query);
    return last ? { totalCount: logins.length, nodes: logins.slice(-Number(last[1])).map((login) => ({ author: { login } })) } : undefined;
  };

  const toNode = (p: FakePull, query: string) => ({
    id: p.id,
    number: p.number,
    title: p.title,
    url: `https://github.com/${p.repo ?? 'acme/app'}/pull/${p.number}`,
    isDraft: p.draft ?? false,
    updatedAt: new Date().toISOString(),
    mergedAt: p.state === 'MERGED' ? '2026-12-20T10:00:00Z' : null,
    closed: (p.state ?? 'OPEN') !== 'OPEN',
    additions: 10,
    deletions: 2,
    reviewDecision: p.review ?? null,
    mergeable: p.conflicting === null ? 'UNKNOWN' : p.conflicting ? 'CONFLICTING' : 'MERGEABLE',
    repository: { nameWithOwner: p.repo ?? 'acme/app' },
    author: { login: p.author },
    comments: lastOf(query, 'comments', p.commenters ?? []),
    reviews: lastOf(
      query,
      'reviews',
      (p.reviews ?? []).filter((r) => r.state === 'COMMENTED' || !query.includes('states: [COMMENTED]')).map((r) => r.login),
    ),
    commits: { nodes: [{ commit: { statusCheckRollup: p.checks ? { state: p.checks } : null } }] },
    reviewRequests: {
      nodes: [
        ...(p.reviewers ?? []).map((login) => ({ requestedReviewer: { login } })),
        ...(p.teams ?? []).map(() => ({ requestedReviewer: {} })),
        ...(p.hiddenReviewer ? [{ requestedReviewer: null }] : []),
      ],
    },
    assignees: { nodes: (p.assignees ?? []).map((login) => ({ login })) },
  });

  const restriction = (owner: string) =>
    `Although you appear to have the correct authorization credentials, the \`${owner}\` organization has enabled OAuth App access restrictions, meaning that data access to third-parties is limited. For more information on these restrictions, including how to enable this app, visit https://docs.github.com/articles/restricting-access-to-your-organization-s-data/`;

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString();
      const body = text ? (JSON.parse(text) as Record<string, any>) : {};
      const json = (status: number, data: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data));
      const authorized = req.headers.authorization === `Bearer ${state.validToken}`;
      const path = new URL(req.url ?? '/', 'http://github.test').pathname;
      const { trouble } = state;
      if (trouble) return res.writeHead(trouble.status, { 'content-type': 'application/json', ...trouble.headers }).end(JSON.stringify(trouble.body));

      if (req.method === 'POST' && req.url === '/login/oauth/access_token' && body.client_id === APP_CLIENT_ID) {
        const verifierOk = crypto.createHash('sha256').update(String(body.code_verifier)).digest('base64url') === state.appChallenge;
        if (body.client_secret !== APP_CLIENT_SECRET) return json(200, { error: 'incorrect_client_credentials' });
        if (body.code !== 'app-code' || !verifierOk) return json(200, { error: 'bad_verification_code' });
        return json(200, { access_token: APP_TOKEN, token_type: 'bearer' });
      }
      if (req.method === 'GET' && path.startsWith('/user/installations')) {
        if (req.headers.authorization !== `Bearer ${APP_TOKEN}`) return json(401, { message: 'Bad credentials' });
        const repos = /^\/user\/installations\/(\d+)\/repositories$/.exec(path);
        const asked = new URL(req.url!, 'http://github.test').searchParams;
        const [size, at] = [Math.min(Number(asked.get('per_page') ?? 30), 100), Number(asked.get('page') ?? 1) - 1];
        const page = <T>(all: T[]) => all.slice(at * size, (at + 1) * size);
        if (!repos) return json(200, { total_count: state.installations.length, installations: page(state.installations).map(({ id }) => ({ id })) });
        const installation = state.installations.find((i) => i.id === Number(repos[1]));
        return installation ? json(200, { total_count: installation.repos.length, repositories: page(installation.repos) }) : json(404, {});
      }
      if (req.method === 'DELETE' && req.url === `/applications/${APP_CLIENT_ID}/token`) {
        const basic = `Basic ${Buffer.from(`${APP_CLIENT_ID}:${APP_CLIENT_SECRET}`).toString('base64')}`;
        if (req.headers.authorization !== basic) return json(401, {});
        state.appRevoked.push(String(body.access_token));
        return res.writeHead(204).end();
      }

      if (req.method === 'POST' && req.url === '/login/oauth/access_token') {
        const verifierOk = crypto.createHash('sha256').update(String(body.code_verifier)).digest('base64url') === state.challenge;
        if (body.client_id !== CLIENT_ID || body.client_secret !== CLIENT_SECRET) return json(200, { error: 'incorrect_client_credentials' });
        if (body.code !== 'good-code' || !verifierOk) return json(200, { error: 'bad_verification_code' });
        return json(200, { access_token: TOKEN, scope: 'repo', token_type: 'bearer' });
      }
      if (req.method === 'GET' && req.url === '/user') {
        return authorized ? json(200, { id: 4242, login: 'octo', name: 'Octo Cat' }) : json(401, { message: 'Bad credentials' });
      }
      if (req.method === 'POST' && path === '/repos/acme/site/merges' && authorized) {
        state.mutations.push({ field: 'merges', variables: body });
        state.site.beforeMerge();
        const site = state.site.pulls.get(Number(String(body.base).replace('change-', '')))!;
        const parents = [{ sha: oidOf(site.changes) }, { sha: oidOf(state.site.main) }];
        site.changes = [...state.site.main, ...site.changes.filter((c) => !state.site.main.includes(c))];
        return json(201, { sha: oidOf(site.changes), parents });
      }
      if (req.method === 'POST' && req.url === '/graphql') {
        if (!authorized) return json(401, { message: 'Bad credentials' });
        const query = String(body.query);
        if (/\bon Team\b/.test(query)) {
          return json(200, {
            errors: [{ type: 'INSUFFICIENT_SCOPES', message: "The 'combinedSlug' field requires one of the following scopes: ['read:org']" }],
          });
        }
        if ((query.match(/\bsearch\(/g) ?? []).length > 1) return json(502, { message: 'Server Error' });
        if (query.includes('query Pulls')) {
          const search = String(body.variables.query);
          state.searches.push(search);
          const errors: unknown[] = [];
          const nodes = (list: FakePull[]) =>
            list.map((p, index) => {
              const owner = (p.repo ?? 'acme/app').split('/')[0]!;
              if (!state.restricted.includes(owner)) return toNode(p, query);
              errors.push({
                type: 'FORBIDDEN',
                path: ['search', 'nodes', index],
                extensions: { saml_failure: false },
                locations: [{ line: 4, column: 3 }],
                message: restriction(owner),
              });
              return null;
            });
          const list = search.includes('review-requested:')
            ? state.reviewRequested
            : search.includes('is:merged')
              ? []
              : state.authored;
          const data = { viewer: { login: 'octo' }, search: { nodes: nodes(list) } };
          return json(200, errors.length > 0 ? { data, errors } : { data });
        }
        if (query.startsWith('mutation')) {
          const field = /\{\s*(\w+)\(/.exec(query)![1]!;
          state.mutations.push({ field, variables: body.variables });
          const site = [...state.site.pulls.values()].find((p) => p.id === body.variables.id);
          if (site) {
            if (body.variables.head !== oidOf(site.changes)) return json(200, { data: { [field]: null }, errors: [{ message: 'Head branch was modified.' }] });
            const own = site.changes.filter((c) => !state.site.main.includes(c));
            if (field === 'mergePullRequest') (state.site.main.push(...own), (site.state = 'MERGED'));
            return json(200, { data: { [field]: { clientMutationId: null } } });
          }
          if (field === 'addPullRequestReview' && state.refuseReview) {
            return json(200, { data: { [field]: null }, errors: [{ message: state.refuseReview }] });
          }
          return json(200, state.refuseMerge ? { data: { [field]: null }, errors: [{ message: state.refuseMerge }] } : { data: { [field]: { clientMutationId: null } } });
        }
        if (query.includes('query PullHead(')) {
          const { owner, name, number } = body.variables;
          if (`${owner}/${name}` !== 'acme/app' || number !== 21) return json(200, { data: { repository: { pullRequest: null } } });
          return json(200, { data: { repository: { pullRequest: { id: 'PR_21', headRefOid: state.pull21Head } } } });
        }
        if (query.includes('query Pull(') && body.variables.name === 'site') {
          const pull = state.site.pulls.get(body.variables.number);
          if (!pull) return json(200, { data: { repository: { pullRequest: null } } });
          const head = oidOf(pull.changes);
          const fails = pull.changes.includes('a') && pull.changes.includes('b');
          const { state: rollup, contexts } = pull.rollup ?? {
            state: pull.checks === 'pending' ? 'PENDING' : fails ? 'FAILURE' : 'SUCCESS',
            contexts: [run('test', pull.checks === 'pending' ? null : fails ? 'FAILURE' : 'SUCCESS')],
          };
          const first = Number(/contexts\(first: (\d+)\)/.exec(query)![1]);
          return json(200, {
            data: {
              repository: {
                pullRequest: {
                  ...{ id: pull.id, number: body.variables.number, title: `Change ${body.variables.number}`, url: `https://github.com/acme/site/pull/${body.variables.number}`, state: pull.state },
                  ...{ isDraft: false, body: '', createdAt: '2026-12-13T10:00:00Z', baseRefName: 'main', headRefName: `change-${body.variables.number}`, headRefOid: head, isCrossRepository: pull.fork ?? false, additions: 1, deletions: 0 },
                  ...{ mergeable: 'MERGEABLE', reviewDecision: null, mergeStateStatus: rollup === 'SUCCESS' ? 'CLEAN' : 'UNSTABLE', isMergeQueueEnabled: false, autoMergeRequest: null, author: { login: 'octo' } },
                  baseRef: { compare: { behindBy: state.site.main.filter((c) => !pull.changes.includes(c)).length, headTarget: { oid: head } } },
                  repository: { nameWithOwner: 'acme/site', squashMergeAllowed: true, mergeCommitAllowed: false, rebaseMergeAllowed: false, autoMergeAllowed: false },
                  commits: { nodes: [{ commit: { statusCheckRollup: pull.checks === 'none' ? null : { ...(query.includes('statusCheckRollup { state') && { state: rollup }), contexts: { totalCount: contexts.length, nodes: contexts.slice(0, first) } } } }] },
                  ...{ latestReviews: { nodes: [] }, reviewRequests: { nodes: [] }, comments: { totalCount: 0, nodes: [] }, files: { totalCount: 0, nodes: [] } },
                },
              },
            },
          });
        }
        if (query.includes('query Pull(')) {
          const { owner, name, number } = body.variables;
          if (`${owner}/${name}` !== 'acme/app' || number !== 21) return json(200, { data: { repository: { pullRequest: null } } });
          return json(200, {
            data: {
              repository: {
                pullRequest: {
                  id: 'PR_21',
                  mergeStateStatus: 'BLOCKED',
                  headRefOid: 'c'.repeat(40),
                  isMergeQueueEnabled: true,
                  baseRef: { compare: { behindBy: 2, headTarget: { oid: 'b'.repeat(40) } } },
                  autoMergeRequest: null,
                  number: 21,
                  title: 'R-1: Fix range end times',
                  url: 'https://github.com/acme/app/pull/21',
                  state: 'OPEN',
                  isDraft: true,
                  body: 'Parses **9:00 PM**.',
                  createdAt: '2026-12-04T10:00:00Z',
                  baseRefName: 'main',
                  headRefName: 'agent/r-1',
                  additions: 21,
                  deletions: 6,
                  mergeable: 'MERGEABLE',
                  reviewDecision: 'REVIEW_REQUIRED',
                  repository: { nameWithOwner: 'acme/app', squashMergeAllowed: true, mergeCommitAllowed: false, rebaseMergeAllowed: true, autoMergeAllowed: true },
                  author: { login: 'octo' },
                  commits: {
                    nodes: [
                      {
                        commit: {
                          statusCheckRollup: {
                            contexts: {
                              nodes: [
                                { __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS', detailsUrl: 'https://ci.test/1' },
                                { __typename: 'CheckRun', name: 'lint', status: 'IN_PROGRESS', conclusion: null, detailsUrl: null },
                                { __typename: 'StatusContext', context: 'deploy', state: 'FAILURE', targetUrl: null },
                              ],
                            },
                          },
                        },
                      },
                    ],
                  },
                  latestReviews: { nodes: [{ state: 'COMMENTED', author: { login: 'alice' } }, { state: 'PENDING', author: { login: 'bob' } }] },
                  reviewRequests: { nodes: [{ requestedReviewer: { login: 'carol' } }, { requestedReviewer: {} }] },
                  comments: { totalCount: 1, nodes: [{ author: { login: 'alice' }, body: 'Looks fine.', createdAt: '2026-12-04T11:00:00Z', url: 'https://github.com/acme/app/pull/21#c1' }] },
                  files: { totalCount: 2, nodes: [{ path: 'Task.kt', additions: 9, deletions: 6 }, { path: 'TaskTest.kt', additions: 12, deletions: 0 }] },
                },
              },
            },
          });
        }
        if (query.includes('query RepoPulls')) {
          const { owner, name, states, first, after } = body.variables;
          const repo = `${owner}/${name}`;
          if (state.slow.includes(repo)) return json(502, { message: 'Server Error' });
          if (state.restricted.includes(owner)) return json(200, { data: { repository: null }, errors: [{ type: 'FORBIDDEN', path: ['repository'], message: restriction(owner) }] });
          if (state.unseen.includes(repo)) {
            return json(200, { data: { repository: null }, errors: [{ type: 'NOT_FOUND', path: ['repository'], message: `Could not resolve to a Repository with the name '${repo}'.` }] });
          }
          const list = state.team.filter((p) => (p.repo ?? 'acme/app') === repo && states.includes(p.state ?? 'OPEN'));
          const end = Number(after ?? 0) + first;
          return json(200, {
            data: {
              repository: {
                nameWithOwner: repo,
                pullRequests: { totalCount: list.length, pageInfo: { hasNextPage: end < list.length, endCursor: String(end) }, nodes: list.slice(end - first, end).map((p) => toNode(p, query)) },
              },
            },
          });
        }
        if (query.includes('query Branches')) {
          const ref = (name: string, pulls: number, date: string) => ({
            name,
            associatedPullRequests: { totalCount: pulls },
            target: { messageHeadline: `Work on ${name}`, committedDate: date },
          });
          return json(200, {
            data: {
              r0: {
                nameWithOwner: `${body.variables.o0}/${body.variables.n0}`,
                defaultBranchRef: { name: 'main' },
                refs: {
                  nodes: [
                    ref('main', 0, '2026-11-20T10:00:00Z'),
                    ref('dana/old', 1, '2026-11-19T10:00:00Z'),
                    ref('dana/new', 0, '2026-11-21T10:00:00Z'),
                  ],
                },
              },
            },
          });
        }
        if (query.includes('query States')) {
          const nodes = (body.variables.ids as string[]).map((id) => {
            const ending = state.endings.get(id);
            return ending ? { id, state: ending.state, mergedBy: ending.mergedBy ? { login: ending.mergedBy } : null } : null;
          });
          return json(200, { data: { nodes } });
        }
      }
      if (req.method === 'GET' && path === '/repos/acme/app/pulls/21/files' && authorized && !state.unseen.includes('acme/app')) {
        const { searchParams } = new URL(req.url!, 'http://github.test');
        const [size, page] = [Number(searchParams.get('per_page')), Number(searchParams.get('page'))];
        state.whileListing();
        return json(200, state.pull21Files.slice(size * (page - 1), size * page));
      }
      if (req.method === 'POST' && path === '/repos/acme/app/pulls') {
        if (!authorized) return json(401, {});
        state.opened.push(body);
        return json(201, { html_url: 'https://github.com/acme/app/pull/9', number: 9 });
      }
      if (req.method === 'DELETE' && req.url === `/applications/${CLIENT_ID}/grant`) {
        state.revoked.push({ authorization: req.headers.authorization, body });
        return res.writeHead(204).end();
      }
      json(404, { message: 'Not Found' });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    state,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function startFakePushService() {
  const received: Buffer[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      received.push(Buffer.concat(chunks));
      res.writeHead(201).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    host: `127.0.0.1:${(server.address() as AddressInfo).port}`,
    received,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function makeSubscription(endpoint: string) {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = crypto.randomBytes(16).toString('base64url');
  return {
    json: { endpoint, keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth } },
    decrypt: (body: Buffer) =>
      JSON.parse(ece.decrypt(body, { version: 'aes128gcm', privateKey: ecdh, authSecret: auth }).toString()) as PushPayload,
  };
}

describe('GitHub connector', () => {
  let instance: WebChatApp;
  let server: http.Server;
  let baseUrl: string;
  let github: Awaited<ReturnType<typeof startFakeGithub>>;
  let pushService: Awaited<ReturnType<typeof startFakePushService>>;
  let cookie = '';
  let userId = 0;
  let config: Config;

  async function request<T>(method: string, path: string, init: { body?: unknown; headers?: Record<string, string> } = {}) {
    const res = await fetch(`${baseUrl}/api${path}`, {
      method,
      redirect: 'manual',
      headers: { 'content-type': 'application/json', cookie, ...init.headers },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    const text = await res.text();
    for (const token of [TOKEN, APP_TOKEN]) assert.ok(!text.includes(token), `${method} ${path} answers with the GitHub token`);
    return { res, status: res.status, data: (text && /^[[{]/.test(text) ? JSON.parse(text) : undefined) as T };
  }

  const pollDue = () => instance.sql.query('UPDATE webchat.github_accounts SET polled_at = 0');

  async function addUser(username: string, displayName: string) {
    const [user] = await instance.sql.query<{ id: number }>(
      `INSERT INTO webchat.users (username, display_name, password_hash, created_at, auth_version)
       VALUES ($1, $2, 'unused', $3, 2) RETURNING id`,
      [username, displayName, Date.now()],
    );
    const { token, tokenHash } = newSessionToken();
    await instance.sql.query('INSERT INTO webchat.sessions (token_hash, user_id, created_at, expires_at) VALUES ($1, $2, $3, $4)', [
      tokenHash,
      user!.id,
      Date.now(),
      Date.now() + 3600_000,
    ]);
    return { id: user!.id, cookie: `webchat_sid=${token}` };
  }

  async function addProject(name: string, memberIds: number[]) {
    const now = Date.now();
    const [project] = await instance.sql.query<{ id: number }>(
      'INSERT INTO webchat.projects (name, created_by, created_at) VALUES ($1, $2, $3) RETURNING id',
      [name, memberIds[0], now],
    );
    const [general] = await instance.sql.query<{ id: number }>(
      `INSERT INTO webchat.conversations (type, title, project_id, created_at, updated_at, key_id)
       VALUES ('channel', 'general', $1, $2, $2, $3) RETURNING id`,
      [project!.id, now, 'k'.repeat(22)],
    );
    for (const id of memberIds) {
      await instance.sql.query('INSERT INTO webchat.project_members (project_id, user_id, added_by, joined_at) VALUES ($1, $2, $3, $4)', [
        project!.id,
        id,
        memberIds[0],
        now,
      ]);
      await instance.sql.query('INSERT INTO webchat.members (conversation_id, user_id, joined_at) VALUES ($1, $2, $3)', [general!.id, id, now]);
    }
    return { projectId: project!.id, generalId: general!.id };
  }

  before(async () => {
    github = await startFakeGithub();
    pushService = await startFakePushService();
    const silent = { info() {}, warn() {}, error() {} };
    config = {
      port: 0,
      host: '127.0.0.1',
      databaseUrl: undefined,
      databaseCaCert: undefined,
      pgliteDir: ':memory:',
      inviteCode: 'friends-only',
      vapidPublicKey: undefined,
      vapidPrivateKey: undefined,
      vapidSubject: 'mailto:test@example.com',
      trustProxy: false,
      sessionDays: 1,
      extraPushHosts: [pushService.host],
      barkApnsKey: undefined,
      barkApnsKeyId: 'LH4T9V5U4R',
      barkApnsTeamId: '5U8LBRXG3A',
      barkTokenSecret: undefined,
      apnsOrigin: 'https://api.push.apple.com',
      clientDir: null,
      githubClientId: CLIENT_ID,
      githubClientSecret: CLIENT_SECRET,
      githubCallbackUrl: undefined,
      githubAppSlug: APP_SLUG,
      githubAppClientId: APP_CLIENT_ID,
      githubAppClientSecret: APP_CLIENT_SECRET,
      githubWebhookSecret: WEBHOOK_SECRET,
      githubAppCallbackUrl: undefined,
      githubOauthUrl: github.url,
      githubApiUrl: github.url,
      githubPollSeconds: 0,
      cronSecret: CRON_SECRET,
      build: undefined,
      filesDir: undefined,
      filesSecret: undefined,
      logger: silent,
    };
    instance = await createTestApp(config);
    server = http.createServer(instance.app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    ({ id: userId, cookie } = await addUser('dana', 'Dana'));

    github.state.authored = [
      { id: 'PR_mine_1', number: 1, title: 'Add login page', author: 'octo', review: 'REVIEW_REQUIRED', checks: 'PENDING' },
      { id: 'PR_mine_2', number: 2, title: 'Fix typo', author: 'octo', checks: 'SUCCESS', commenters: ['alice'] },
      { id: 'PR_mine_3', number: 3, title: 'Bump deps', author: 'octo' },
    ];
  });

  after(async () => {
    await new Promise<void>((resolve) => server?.close(() => resolve()));
    await instance?.close();
    await github?.close();
    await pushService?.close();
  });

  test('connecting sends the browser to GitHub with a state and a PKCE challenge', async () => {
    const { status, res } = await request('GET', '/github/connect');
    assert.equal(status, 303);
    const location = new URL(res.headers.get('location')!);
    assert.equal(`${location.origin}${location.pathname}`, `${github.url}/login/oauth/authorize`);
    assert.equal(location.searchParams.get('client_id'), CLIENT_ID);
    assert.equal(location.searchParams.get('scope'), 'repo');
    assert.equal(location.searchParams.get('redirect_uri'), `${baseUrl}/api/github/callback`);
    assert.equal(location.searchParams.get('code_challenge_method'), 'S256');
    assert.match(res.headers.get('set-cookie') ?? '', /webchat_github=.+HttpOnly/i);
  });

  test('the callback refuses a state from anywhere else, and reports a cancelled sign-in', async () => {
    const { res } = await request('GET', '/github/connect');
    const stateCookie = res.headers.get('set-cookie')!.split(';')[0]!;
    const headers = { cookie: `${cookie}; ${stateCookie}` };

    const forged = await request('GET', '/github/callback?code=good-code&state=attacker', { headers });
    assert.equal(forged.res.headers.get('location'), '/?github=error');
    const noCookie = await request('GET', `/github/callback?code=good-code&state=${new URL(res.headers.get('location')!).searchParams.get('state')}`);
    assert.equal(noCookie.res.headers.get('location'), '/?github=error');
    const denied = await request('GET', '/github/callback?error=access_denied&state=x', { headers });
    assert.equal(denied.res.headers.get('location'), '/?github=denied');

    assert.equal((await request<GithubDTO>('GET', '/github')).data.account, null);
  });

  test('a completed sign-in stores the token encrypted and loads the pull requests', async () => {
    const { res } = await request('GET', '/github/connect');
    const authorize = new URL(res.headers.get('location')!);
    github.state.challenge = authorize.searchParams.get('code_challenge')!;
    const stateCookie = res.headers.get('set-cookie')!.split(';')[0]!;
    const callback = await request('GET', `/github/callback?code=good-code&state=${authorize.searchParams.get('state')}`, {
      headers: { cookie: `${cookie}; ${stateCookie}` },
    });
    assert.equal(callback.res.headers.get('location'), '/?github=connected');

    const [row] = await instance.sql.query<{ token: string; github_id: number }>('SELECT token, github_id FROM webchat.github_accounts');
    assert.equal(row!.github_id, 4242);
    assert.ok(!row!.token.includes(TOKEN), 'the token is not stored in plain text');

    const { data } = await request<GithubDTO>('GET', '/github');
    assert.deepEqual(data.account, { login: 'octo', name: 'Octo Cat', notify: true });
    assert.equal(data.appConfigured, true, 'projects can link repositories, so the page shows the button');
    assert.deepEqual(
      data.pulls!.authored.map((p) => [p.number, p.review, p.checks]),
      [
        [1, 'review_required', 'pending'],
        [2, null, 'success'],
        [3, null, null],
      ],
    );
    assert.deepEqual(data.events, [], 'the first poll only records the pull requests');
    assert.ok(github.state.searches.includes('is:pr is:open archived:false sort:updated-desc review-requested:octo'));
    assert.ok(!JSON.stringify(data).includes(TOKEN), 'the token never reaches the browser');
  });

  test('changes between polls become events and pushes, but not the user’s own comments', async () => {
    const phone = makeSubscription(`http://${pushService.host}/dana-phone`);
    assert.equal((await request('POST', '/push/subscribe', { body: phone.json })).status, 204);
    pushService.received.length = 0;

    github.state.reviewRequested = [{ id: 'PR_theirs_9', number: 9, title: 'Refactor API', author: 'alice' }];
    github.state.authored = [
      { id: 'PR_mine_1', number: 1, title: 'Add login page', author: 'octo', review: 'APPROVED', checks: 'FAILURE' },
      { id: 'PR_mine_2', number: 2, title: 'Fix typo', author: 'octo', checks: 'SUCCESS', commenters: ['alice', 'octo'] },
    ];
    github.state.endings.set('PR_mine_3', { state: 'MERGED', mergedBy: 'hubot' });
    await pollDue();

    const { data } = await request<GithubDTO>('GET', '/github');
    assert.deepEqual(
      data.events.map((e) => [e.kind, e.number, e.actor]).sort(),
      [
        ['approved', 1, null],
        ['checks_failed', 1, null],
        ['merged', 3, 'hubot'],
        ['review_requested', 9, 'alice'],
      ],
    );
    assert.deepEqual(data.pulls!.reviewRequested.map((p) => p.number), [9]);

    const payloads = pushService.received.map((body) => phone.decrypt(body));
    assert.deepEqual(payloads.map((p) => p.title).sort(), [
      'Checks failed on your pull request',
      'Your pull request was approved',
      'alice asked for your review',
    ]);
    for (const payload of payloads) {
      assert.equal(payload.kind, 'github');
      assert.match(payload.url!, /^https:\/\/github\.com\/acme\/app\/pull\/\d+$/);
      assert.match(payload.tag, /^github-acme\/app#\d+$/);
    }
    assert.equal(payloads.find((p) => p.title === 'alice asked for your review')!.body, 'Refactor API (acme/app#9)');
    assert.equal(data.events[0]!.kind, 'review_requested', 'the most important change is the newest event');
  });

  test('with alerts off, changes are still recorded but nothing is pushed', async () => {
    assert.equal((await request('PATCH', '/github', { body: {} })).status, 400);
    assert.equal((await request('PATCH', '/github', { body: { notify: 'no' } })).status, 400);
    assert.equal((await request<GithubDTO>('PATCH', '/github', { body: { notify: false } })).data.account!.notify, false);
    pushService.received.length = 0;
    github.state.authored[1] = { ...github.state.authored[1]!, commenters: ['alice', 'octo', 'bob'] };
    await pollDue();

    const { data } = await request<GithubDTO>('GET', '/github');
    assert.deepEqual([data.events[0]!.kind, data.events[0]!.actor], ['commented', 'bob']);
    assert.equal(pushService.received.length, 0);
  });

  async function eventsBetween(number: number, first: Partial<FakePull>, then: Partial<FakePull>) {
    let events: GithubDTO['events'] = [];
    for (const change of [first, then]) {
      github.state.authored = [{ id: `PR_mine_${number}`, number, title: 'Add search', author: 'octo', ...change }];
      await pollDue();
      ({ events } = (await request<GithubDTO>('GET', '/github')).data);
    }
    return events.filter((e) => e.number === number).map((e) => [e.kind, e.actor]);
  }
  const commented = (...logins: string[]) => logins.map((login) => ({ state: 'COMMENTED' as const, login }));

  test('a review submitted as Comment becomes an event, though it moves neither the decision nor the comment count (R-015)', async () => {
    const before = { review: 'REVIEW_REQUIRED' as const, commenters: ['bob'] };
    assert.deepEqual(await eventsBetween(41, before, { ...before, reviews: commented('alice') }), [['commented', 'alice']]);
  });

  test('a comment becomes an event even when the user answered it before the next poll (R-015)', async () => {
    assert.deepEqual(await eventsBetween(42, { commenters: ['bob'] }, { commenters: ['bob', 'alice', 'octo'] }), [['commented', 'alice']]);
  });

  test('a review comment becomes an event even when the user replied to it before the next poll (R-015)', async () => {
    assert.deepEqual(await eventsBetween(43, {}, { reviews: commented('alice', 'octo') }), [['commented', 'alice']]);
  });

  test('the user’s own replies are no event, an approval is only an approval, and one poll tells of comments once', async () => {
    const seen = { commenters: ['alice'], reviews: commented('alice') };
    assert.deepEqual(await eventsBetween(44, seen, { commenters: ['alice', 'octo'], reviews: commented('alice', 'octo') }), []);
    assert.deepEqual(await eventsBetween(45, {}, { review: 'APPROVED', reviews: [{ state: 'APPROVED', login: 'alice' }] }), [['approved', null]]);
    assert.deepEqual(await eventsBetween(46, {}, seen), [['commented', 'alice']]);
  });

  test('a conflict GitHub is checking again still stands, and is reported once', async () => {
    const conflicts: boolean[] = [];
    let events: GithubDTO['events'] = [];
    for (const conflicting of [false, true, null, true, false, null]) {
      github.state.authored = [{ id: 'PR_mine_40', number: 40, title: 'Move files', author: 'octo', conflicting }];
      await pollDue();
      const { data } = await request<GithubDTO>('GET', '/github');
      conflicts.push(data.pulls!.authored[0]!.conflicts);
      events = data.events;
    }
    assert.deepEqual(conflicts, [false, true, true, true, false, false]);
    assert.equal(events.filter((e) => e.kind === 'conflicts' && e.number === 40).length, 1);
  });

  test('the poll never asks for teams, which need read:org, and leaves a team asked to review out', async () => {
    github.state.authored.push({
      id: 'PR_mine_4',
      number: 4,
      title: 'Add sign-up page',
      author: 'octo',
      reviewers: ['eve-gh'],
      teams: ['acme/designers'],
      hiddenReviewer: true,
      assignees: ['octo'],
    });
    await pollDue();
    const { data } = await request<GithubDTO>('GET', '/github');
    assert.equal(data.error, null);
    const pull = data.pulls!.authored.find((p) => p.number === 4)!;
    assert.deepEqual([pull.reviewers, pull.assignees], [['eve-gh'], ['octo']]);
  });

  test('an organization that restricts OAuth Apps is named, and its pull requests are left out (K-6)', async () => {
    github.state.restricted = ['classroom'];
    github.state.authored.push({ id: 'PR_hw_1', number: 1, title: 'Homework 1', author: 'octo', repo: 'classroom/hw1' });
    github.state.reviewRequested.push({ id: 'PR_hw_2', number: 2, title: 'Homework 2', author: 'alice', repo: 'classroom/hw1' });
    await pollDue();
    let { data } = await request<GithubDTO>('GET', '/github');
    assert.equal(data.error, null, 'the rest of the answer is still shown');
    assert.deepEqual(data.pulls!.hiddenOrganizations, ['classroom'], 'named once, however many pull requests it hides');
    assert.ok(!JSON.stringify(data.pulls).includes('Homework'), 'GitHub left them out, and nothing invents them');
    assert.ok(data.pulls!.authored.some((p) => p.number === 4), 'pull requests from elsewhere still show');

    github.state.restricted = [];
    await pollDue();
    ({ data } = await request<GithubDTO>('GET', '/github'));
    assert.deepEqual(data.pulls!.hiddenOrganizations, []);
    assert.ok(data.pulls!.authored.some((p) => p.repo === 'classroom/hw1'));
    github.state.authored = github.state.authored.filter((p) => p.repo !== 'classroom/hw1');
    github.state.reviewRequested = github.state.reviewRequested.filter((p) => p.repo !== 'classroom/hw1');
    await pollDue();
    await request('GET', '/github');
  });

  test('a project’s repository the token cannot see is left out of the All view, not the whole poll', async () => {
    const { projectId } = await addProject('Thesis', [userId]);
    for (const [repoId, repo] of [[9101, 'acme/secret'], [9102, 'classroom/hw2'], [9105, 'acme/app']] as const) {
      await instance.sql.query(
        `INSERT INTO webchat.project_repos (project_id, repo, added_at, repo_id, installation_id)
         VALUES ($1, $2, $3, $4, 77)`,
        [projectId, repo, Date.now(), repoId],
      );
    }
    github.state.unseen = ['acme/secret'];
    github.state.restricted = ['classroom'];
    github.state.team = [{ id: 'PR_team_7', number: 7, title: 'Tidy styles', author: 'alice' }];
    await pollDue();
    const { data } = await request<GithubDTO>('GET', '/github');
    assert.equal(data.error, null);
    assert.deepEqual(data.pulls!.team!.map((p) => p.title), ['Tidy styles'], 'the repositories it can see still show');
    assert.deepEqual(data.pulls!.hiddenOrganizations, ['classroom'], 'and the banner still names a restricted organization');

    await instance.sql.query('DELETE FROM webchat.projects WHERE id = $1', [projectId]);
    github.state.unseen = [];
    github.state.restricted = [];
    github.state.team = [];
  });

  test('a repository that times out keeps its last list, and the other lists still update', async () => {
    const { projectId } = await addProject('Agents', [userId]);
    await instance.sql.query(
      `INSERT INTO webchat.project_repos (project_id, repo, added_at, repo_id, installation_id)
       VALUES ($1, 'acme/busy', $2, 9103, 77)`,
      [projectId, Date.now()],
    );
    github.state.team = [{ id: 'PR_busy_4', number: 4, title: 'Speed up CI', author: 'alice', repo: 'acme/busy' }];
    await pollDue();
    await request('GET', '/github');

    github.state.slow = ['acme/busy'];
    github.state.reviewRequested = [{ id: 'PR_theirs_12', number: 12, title: 'Add search', author: 'alice' }];
    await pollDue();
    const { data } = await request<GithubDTO>('GET', '/github');
    assert.equal(data.error, null);
    assert.deepEqual(data.pulls!.team!.map((p) => p.title), ['Speed up CI'], 'the All list from the last poll stays');
    assert.deepEqual(data.pulls!.reviewRequested.map((p) => p.number), [12]);
    assert.ok(data.events.some((e) => e.kind === 'review_requested' && e.number === 12), 'the alert still comes');

    await instance.sql.query('DELETE FROM webchat.projects WHERE id = $1', [projectId]);
    github.state.slow = [];
    github.state.team = [];
    github.state.reviewRequested = [];
  });

  test('the board shows every open pull request of a linked repository, and pages back through the finished ones', async () => {
    const { projectId } = await addProject('Big', [userId]);
    await instance.sql.query(
      `INSERT INTO webchat.project_repos (project_id, repo, added_at, repo_id, installation_id)
       VALUES ($1, 'acme/big', $2, 9104, 77)`,
      [projectId, Date.now()],
    );
    const pull = (number: number, state: FakePull['state']): FakePull => ({ id: `PR_big_${number}`, number, title: `Change ${number}`, author: 'alice', repo: 'acme/big', state });
    github.state.team = [
      ...Array.from({ length: 34 }, (_, i) => pull(100 - i, 'MERGED')),
      pull(50, 'CLOSED'),
      ...Array.from({ length: 32 }, (_, i) => pull(32 - i, 'OPEN')),
    ];
    await pollDue();
    const { pulls } = (await request<GithubDTO>('GET', '/github')).data;
    const open = pulls!.team!.filter((p) => !p.closed);
    assert.deepEqual(open.map((p) => p.number), Array.from({ length: 32 }, (_, i) => 32 - i), 'however many others changed since');
    assert.deepEqual(pulls!.finished!.map(({ repo, total }) => [repo, total]), [['acme/big', 35]]);

    const older = await request<PullPageDTO>('GET', `/github/pulls/acme/big?after=${pulls!.finished![0]!.next}`);
    assert.equal(older.data.next, null, 'the last page says so');
    const finished = [...pulls!.team!.filter((p) => p.closed), ...older.data.pulls];
    assert.deepEqual(finished.map((p) => p.id), github.state.team.slice(0, 35).map((p) => p.id), 'merged and closed, each once');

    github.state.unseen = ['acme/big'];
    assert.equal((await request('GET', '/github/pulls/acme/big')).status, 502, 'GitHub decides what the account may see');
    assert.equal((await request('GET', '/github/pulls/acme/a%20b')).status, 400);

    await instance.sql.query('DELETE FROM webchat.projects WHERE id = $1', [projectId]);
    github.state.unseen = [];
    github.state.team = [];
  });

  let eve: Awaited<ReturnType<typeof addUser>>;
  let finn: Awaited<ReturnType<typeof addUser>>;
  let capstone: Awaited<ReturnType<typeof addProject>>;
  const reposPath = () => `/projects/${capstone.projectId}/repos`;

  async function signInToApp(state?: string) {
    const { res } = await request('GET', `/github/app/link?project=${capstone.projectId}`);
    const authorize = new URL(res.headers.get('location')!);
    github.state.appChallenge = authorize.searchParams.get('code_challenge')!;
    const stateCookie = res.headers.get('set-cookie')!.split(';')[0]!;
    return request('GET', `/github/app/callback?code=app-code&state=${state ?? authorize.searchParams.get('state')}`, {
      headers: { cookie: `${cookie}; ${stateCookie}` },
    });
  }

  async function webhook(event: string, payload: unknown, options: { delivery?: string; secret?: string } = {}) {
    const body = JSON.stringify(payload);
    const signature = crypto.createHmac('sha256', options.secret ?? WEBHOOK_SECRET).update(body).digest('hex');
    const res = await fetch(`${baseUrl}/api/github/webhook`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-github-event': event,
        'x-github-delivery': options.delivery ?? crypto.randomUUID(),
        'x-hub-signature-256': `sha256=${signature}`,
      },
      body,
    });
    return res.status;
  }

  test('only a project’s owner starts linking, through the GitHub App’s own sign-in', async () => {
    eve = await addUser('eve', 'Eve');
    finn = await addUser('finn', 'Finn');
    capstone = await addProject('Capstone', [userId, eve.id]);

    const asEve = await request('GET', `/github/app/link?project=${capstone.projectId}`, { headers: { cookie: eve.cookie } });
    assert.equal(asEve.res.headers.get('location'), '/?github=repos-error');
    const { res } = await request('GET', `/github/app/link?project=${capstone.projectId}`);
    assert.equal(res.status, 303);
    const authorize = new URL(res.headers.get('location')!);
    assert.equal(`${authorize.origin}${authorize.pathname}`, `${github.url}/login/oauth/authorize`);
    assert.equal(authorize.searchParams.get('client_id'), APP_CLIENT_ID);
    assert.equal(authorize.searchParams.get('scope'), null, 'a GitHub App asks for no scopes');
    assert.equal(authorize.searchParams.get('redirect_uri'), `${baseUrl}/api/github/app/callback`);
    assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');

    const install = await request('GET', `/github/app/install?project=${capstone.projectId}`);
    assert.equal(install.res.headers.get('location'), `${github.url}/apps/${APP_SLUG}/installations/new`);
    const installCookie = install.res.headers.get('set-cookie')!.split(';')[0]!;
    const setup = await request('GET', '/github/app/setup?installation_id=77&setup_action=install', {
      headers: { cookie: `${cookie}; ${installCookie}` },
    });
    assert.equal(setup.res.headers.get('location'), `/api/github/app/link?project=${capstone.projectId}`);
    const setupAsEve = await request('GET', '/github/app/setup', { headers: { cookie: `${eve.cookie}; ${installCookie}` } });
    assert.equal(setupAsEve.res.headers.get('location'), '/');
  });

  test('the app sign-in lists what the owner reaches, keeps no token, and only that can be linked', async () => {
    const forged = await signInToApp('attacker');
    assert.equal(forged.res.headers.get('location'), `/?github=repos-error&project=${capstone.projectId}`);

    const back = await signInToApp();
    assert.equal(back.res.headers.get('location'), `/?github=repos&project=${capstone.projectId}`);
    assert.deepEqual(github.state.appRevoked, [APP_TOKEN], 'the token is revoked once the repositories are listed');

    const view = await request<ProjectReposDTO>('GET', reposPath());
    assert.deepEqual(view.data, {
      configured: true,
      repos: [],
      choices: [
        { repoId: 9001, repo: 'Acme/App' },
        { repoId: 9002, repo: 'acme/site' },
      ],
    });
    const eveView = await request<ProjectReposDTO>('GET', reposPath(), { headers: { cookie: eve.cookie } });
    assert.deepEqual(eveView.data.choices, [], 'only the owner gets choices');
    assert.equal((await request('GET', reposPath(), { headers: { cookie: finn.cookie } })).status, 404, 'outsiders see nothing');

    const asEve = await request<{ code?: string }>('POST', reposPath(), {
      headers: { cookie: eve.cookie },
      body: { repoId: 9001 },
    });
    assert.deepEqual([asEve.status, asEve.data.code], [403, 'not_owner']);
    const unseen = await request<{ code?: string }>('POST', reposPath(), { body: { repoId: 1234 } });
    assert.deepEqual([unseen.status, unseen.data.code], [409, 'no_grant'], 'not one the owner did not show GitHub they reach');

    const linked = await request<ProjectReposDTO>('POST', reposPath(), { body: { repoId: 9001 } });
    assert.equal(linked.status, 200);
    assert.deepEqual(linked.data.repos.map((r) => [r.repoId, r.repo, r.addedBy]), [[9001, 'Acme/App', userId]]);
    assert.deepEqual(linked.data.choices.map((c) => c.repoId), [9002]);
  });

  test('a pull request’s webhook posts nothing and pushes nothing, and a renamed repository keeps its link', async () => {
    const evePhone = makeSubscription(`http://${pushService.host}/eve-phone`);
    assert.equal((await request('POST', '/push/subscribe', { headers: { cookie: eve.cookie }, body: evePhone.json })).status, 204);
    pushService.received.length = 0;
    const opened = (full_name: string) => ({
      action: 'opened',
      pull_request: { number: 12, title: 'Add sign-up page', user: { login: 'octo' } },
      repository: { id: 9001, full_name },
      installation: { id: 77 },
    });
    const linked = async () => (await request<ProjectReposDTO>('GET', reposPath())).data.repos.map((r) => r.repo);

    assert.equal(await webhook('pull_request', opened('acme/forged'), { secret: 'not-the-secret' }), 401);
    assert.deepEqual(await linked(), ['Acme/App']);
    const delivery = crypto.randomUUID();
    assert.equal(await webhook('pull_request', opened('acme/webapp'), { delivery }), 202);
    assert.equal(await webhook('pull_request', opened('acme/late'), { delivery }), 202);
    assert.deepEqual(await linked(), ['acme/webapp'], 'a delivery sent again changes nothing');

    await backgroundDone();
    const { data } = await request<MessageDTO[]>('GET', `/conversations/${capstone.generalId}/messages`, { headers: { cookie: eve.cookie } });
    assert.deepEqual(data, []);
    assert.equal(pushService.received.length, 0);
  });

  test('the owner unlinks, and taking the app off a repository or uninstalling it unlinks too', async () => {
    await request('POST', reposPath(), { body: { repoId: 9002 } });
    assert.equal((await request('DELETE', `${reposPath()}/9002`, { headers: { cookie: eve.cookie } })).status, 403);
    const unlinked = await request<ProjectReposDTO>('DELETE', `${reposPath()}/9002`);
    assert.deepEqual(unlinked.data.repos.map((r) => r.repoId), [9001]);

    await request('POST', reposPath(), { body: { repoId: 9002 } });
    await webhook('installation_repositories', { action: 'removed', installation: { id: 77 }, repositories_removed: [{ id: 9002 }] });
    const afterRemoval = (await request<ProjectReposDTO>('GET', reposPath())).data;
    assert.deepEqual([afterRemoval.repos.map((r) => r.repoId), afterRemoval.choices.map((c) => c.repoId)], [[9001], []]);

    await webhook('installation', { action: 'deleted', installation: { id: 77 } });
    assert.deepEqual((await request<ProjectReposDTO>('GET', reposPath())).data.repos, []);
  });

  test('a choice expires, and linking needs a new sign-in to the app', async () => {
    await signInToApp();
    await instance.sql.query('UPDATE webchat.github_app_grants SET expires_at = 0');
    const stale = await request<{ code?: string }>('POST', reposPath(), { body: { repoId: 9001 } });
    assert.deepEqual([stale.status, stale.data.code], [409, 'no_grant']);
    assert.deepEqual((await request<ProjectReposDTO>('GET', reposPath())).data.choices, []);
  });

  test('a repository the owner can only read or write to on GitHub cannot be linked (K-139)', async () => {
    const [installation] = github.state.installations;
    const repos = installation!.repos;
    const read = { admin: false, maintain: false, push: false, triage: false, pull: true };
    installation!.repos = [
      { id: 9001, full_name: 'Acme/App', permissions: read },
      { id: 9002, full_name: 'acme/site', permissions: { ...read, push: true, triage: true } },
    ];
    const back = await signInToApp();
    installation!.repos = repos;
    assert.equal(back.res.headers.get('location'), `/?github=repos-left-out&project=${capstone.projectId}`, 'the page learns that some are missing (K-178)');
    assert.deepEqual((await request<ProjectReposDTO>('GET', reposPath())).data.choices, []);
    const refused = await request<{ code?: string }>('POST', reposPath(), { body: { repoId: 9001 } });
    assert.deepEqual([refused.status, refused.data.code], [409, 'no_grant']);
  });

  test('the way back from GitHub says that repositories are left out only when some are (K-178)', async () => {
    const [installation] = github.state.installations;
    const repos = installation!.repos;
    const back = async (listed: typeof repos) => {
      installation!.repos = listed;
      const { res } = await signInToApp();
      installation!.repos = repos;
      return [res.headers.get('location'), (await request<ProjectReposDTO>('GET', reposPath())).data.choices.map((c) => c.repoId)];
    };
    const to = (result: string) => `/?github=${result}&project=${capstone.projectId}`;
    const readOnly = { id: 9003, full_name: 'acme/docs', permissions: { admin: false, maintain: false, push: false, triage: false, pull: true } };
    assert.deepEqual(await back([]), [to('repos'), []], 'an empty listing');
    assert.deepEqual(await back([...repos, readOnly]), [to('repos-left-out'), [9001, 9002]], 'the ones they manage are still offered');
  });

  test('every repository they manage is offered, past the first 100 and the first 20 installations (K-454)', async () => {
    const { installations } = github.state;
    const { permissions } = installations[0]!.repos[0]!;
    const many = (from: number, count: number) => Array.from({ length: count }, (_, i) => ({ id: from + i, full_name: `acme/repo-${from + i}`, permissions }));
    github.state.installations = Array.from({ length: 25 }, (_, i) => ({ id: 100 + i, repos: many(10_000 + i * 1000, i === 0 ? 230 : 1) }));
    try {
      await signInToApp();
    } finally {
      github.state.installations = installations;
    }
    const { choices } = (await request<ProjectReposDTO>('GET', reposPath())).data;
    assert.equal(choices.length, 254);
    assert.ok([10_229, 34_000].every((id) => choices.some((c) => c.repoId === id)));
    await instance.sql.query('DELETE FROM webchat.github_app_grants');
  });

  test('the scheduler endpoint needs the CRON_SECRET', async () => {
    assert.equal((await request('GET', '/github/poll', { headers: { cookie: '' } })).status, 401);
    assert.equal((await request('GET', '/github/poll', { headers: { cookie: '', authorization: 'Bearer wrong' } })).status, 401);
    await pollDue();
    const ok = await request<{ polled: number }>('GET', '/github/poll', { headers: { cookie: '', authorization: `Bearer ${CRON_SECRET}` } });
    assert.deepEqual([ok.status, ok.data], [200, { polled: 1 }]);
    const again = await request<{ polled: number }>('GET', '/github/poll', { headers: { cookie: '', authorization: `Bearer ${CRON_SECRET}` } });
    assert.deepEqual(again.data, { polled: 0 });

    assert.equal((await request('GET', '/urgent/ring', { headers: { cookie: '' } })).status, 401, 'the urgent ring too');
    const rang = await request<{ rang: number }>('GET', '/urgent/ring', { headers: { cookie: '', authorization: `Bearer ${CRON_SECRET}` } });
    assert.deepEqual([rang.status, rang.data], [200, { rang: 0 }]);
  });

  test('the pane promises alerts with every tab closed only while a scheduler polls (K-5)', async () => {
    const closedTabAlerts = async (as = cookie) =>
      (await request<GithubDTO>('GET', '/github', { headers: { cookie: as } })).data.alertsWhileClosed;
    await instance.sql.query("DELETE FROM webchat.meta WHERE key = 'github_scheduled_at'");
    assert.equal(await closedTabAlerts(), false, 'nothing has ever polled on a schedule');

    const searches = github.state.searches.length;
    await pollDue();
    await request('GET', '/github?refresh=1');
    assert.ok(github.state.searches.length > searches, 'the tab did poll GitHub');
    assert.equal(await closedTabAlerts(), false);
    await request('GET', '/github/poll', { headers: { cookie: '', authorization: 'Bearer wrong' } });
    assert.equal(await closedTabAlerts(), false, 'a refused call is not a scheduler');

    await request('GET', '/github/poll', { headers: { cookie: '', authorization: `Bearer ${CRON_SECRET}` } });
    assert.equal(await closedTabAlerts(), true);
    const { cookie: stranger } = await addUser('gwen', 'Gwen');
    assert.equal(await closedTabAlerts(stranger), true, 'the connect card sees it too');

    await instance.sql.query("UPDATE webchat.meta SET value = $1 WHERE key = 'github_scheduled_at'", [String(Date.now() - 11 * 60_000)]);
    assert.equal(await closedTabAlerts(), false, 'a scheduler that stopped 11 minutes ago no longer counts');
    assert.equal(await closedTabAlerts(stranger), false);
  });

  test('when GitHub refuses the token, the user is asked to connect again and polling stops', async () => {
    github.state.validToken = 'something-else';
    await pollDue();
    const { data } = await request<GithubDTO>('GET', '/github');
    assert.equal(data.reconnect, true);
    assert.match(data.error!, /Connect GitHub again/);

    const searches = github.state.searches.length;
    await pollDue();
    await request('GET', '/github');
    assert.equal(github.state.searches.length, searches, 'no more polls with a refused token');
    github.state.validToken = TOKEN;
  });

  test('a branch with no pull request yet opens as a draft into the default branch, through the server', async () => {
    const { data: branches } = await request<BranchChoiceDTO[]>('GET', '/github/branches');
    assert.deepEqual(
      branches.map((b) => [b.repo, b.branch, b.title]),
      [['acme/app', 'dana/new', 'Work on dana/new']],
      'neither the default branch nor one with a pull request is offered',
    );
    const bad = await request('POST', '/github/pulls', { body: { repo: 'acme/app', base: 'main', branch: '', title: 'Hi' } });
    assert.equal(bad.res.status, 400);
    const { res, data } = await request<{ url: string }>('POST', '/github/pulls', {
      body: { repo: 'acme/app', base: 'main', branch: 'dana/new', title: 'Work on dana/new' },
    });
    assert.equal(res.status, 200);
    assert.equal(data.url, 'https://github.com/acme/app/pull/9');
    assert.deepEqual(github.state.opened, [{ title: 'Work on dana/new', head: 'dana/new', base: 'main', draft: true }]);
    assert.ok(!JSON.stringify([branches, data]).includes(TOKEN), 'the token never reaches the browser');
  });

  test('a pull request’s details come from GitHub with the user’s token, and an unknown one is refused (R-096)', async () => {
    const { res, data } = await request<PullDetailsDTO>('GET', '/github/pulls/acme/app/21');
    assert.equal(res.status, 200);
    assert.equal(data.state, 'open');
    assert.equal(data.draft, true);
    assert.equal(data.body, 'Parses **9:00 PM**.');
    assert.deepEqual(
      data.checks.map((c) => [c.name, c.state]),
      [
        ['test', 'success'],
        ['lint', 'pending'],
        ['deploy', 'failure'],
      ],
    );
    assert.deepEqual(data.reviews, [{ login: 'alice', state: 'commented' }], 'a pending review of one’s own is not a verdict');
    assert.deepEqual(data.requested, ['carol'], 'a team asked to review is left out');
    assert.deepEqual([data.comments.total, data.files.total, data.files.list[0]?.path], [1, 2, 'Task.kt']);
    assert.ok(!JSON.stringify(data).includes(TOKEN), 'the token never reaches the browser');
    assert.equal((await request('GET', '/github/pulls/acme/app/22')).res.status, 502);
    assert.equal((await request('GET', '/github/pulls/acme/app/0')).res.status, 400);
    assert.deepEqual([data.id, data.methods, data.autoMerge, data.autoMergeBy, data.mergeable], ['PR_21', ['squash', 'rebase'], true, null, false]);
    assert.deepEqual([data.head, data.behind, data.queue, data.line], ['c'.repeat(40), null, true, null], 'nothing is behind until GitHub compared the newest head');
  });

  test('a merge goes to GitHub as the user, and GitHub’s refusal reaches them (R-097)', async () => {
    const merge = (body: object) => request('POST', '/github/merge', { body: { id: 'PR_21', ...body } });
    assert.equal((await merge({ action: 'close', method: 'squash' })).res.status, 400);
    assert.equal((await merge({ action: 'merge', method: 'octopus' })).res.status, 400);
    assert.equal((await merge({ action: 'ready', method: 'squash' })).res.status, 204);
    assert.equal((await merge({ action: 'merge', method: 'squash' })).res.status, 400, 'it names the commit its viewer saw');
    const head = 'c'.repeat(40);
    assert.equal((await merge({ action: 'auto', method: 'rebase', head })).res.status, 204);
    assert.deepEqual(
      github.state.mutations.map((m) => [m.field, m.variables]),
      [
        ['markPullRequestReadyForReview', { id: 'PR_21' }],
        ['enablePullRequestAutoMerge', { id: 'PR_21', method: 'REBASE', head }],
      ],
    );
    github.state.refuseMerge = 'Required status check "test" is in progress.';
    const refused = await request<{ error: string }>('POST', '/github/merge', { body: { id: 'PR_21', action: 'merge', method: 'squash', head } });
    assert.equal(refused.res.status, 502);
    assert.equal(refused.data.error, 'GitHub refused it: Required status check "test" is in progress.');
    github.state.refuseMerge = '';
  });

  test('a review goes to GitHub on the seen commit, refuses a moved branch, and has its own rate limit (R-37)', async () => {
    const head = 'c'.repeat(40);
    github.state.pull21Head = head;
    const review = (body: object, number = 21) =>
      request<{ error?: string; code?: string }>('POST', `/github/pulls/acme/app/${number}/review`, { body });

    assert.equal((await review({ event: 'dismiss', body: 'no', head })).status, 400);
    assert.equal((await review({ event: 'comment', body: '   ', head })).status, 400, 'Comment needs text');
    assert.equal((await review({ event: 'request_changes', body: '', head })).status, 400, 'Request changes needs text');
    assert.equal((await review({ event: 'approve', body: '' })).status, 400, 'names the commit its viewer saw');
    assert.equal((await review({ event: 'approve', body: '', head }, 22)).status, 502, 'unknown pull request');

    const mutationsBefore = github.state.mutations.length;
    assert.equal((await review({ event: 'approve', body: '', head })).status, 204);
    assert.equal((await review({ event: 'comment', body: '  Looks good.  ', head })).status, 204);
    assert.equal((await review({ event: 'request_changes', body: 'Fix the typo.', head })).status, 204);
    assert.deepEqual(
      github.state.mutations.slice(mutationsBefore).map((m) => [m.field, m.variables]),
      [
        ['addPullRequestReview', { id: 'PR_21', commit: head, event: 'APPROVE', body: null }],
        ['addPullRequestReview', { id: 'PR_21', commit: head, event: 'COMMENT', body: 'Looks good.' }],
        ['addPullRequestReview', { id: 'PR_21', commit: head, event: 'REQUEST_CHANGES', body: 'Fix the typo.' }],
      ],
    );

    github.state.pull21Head = 'd'.repeat(40);
    const moved = await review({ event: 'approve', body: '', head });
    assert.equal(moved.status, 409);
    assert.equal(moved.data.code, 'head_moved');
    assert.equal(github.state.mutations.length, mutationsBefore + 3, 'no review mutation runs when the branch moved');

    github.state.pull21Head = head;
    github.state.refuseReview = 'Can not approve your own pull request.';
    const refused = await review({ event: 'approve', body: '', head });
    assert.equal(refused.status, 502);
    assert.equal(refused.data.error, 'GitHub refused it: Can not approve your own pull request.');
    github.state.refuseReview = '';

    for (let i = 0; i < 14; i++) {
      assert.equal((await review({ event: 'approve', body: '', head })).status, 204);
    }
    const limited = await review({ event: 'approve', body: '', head });
    assert.equal(limited.status, 429, 'rate limited after 20 reviews in 15 minutes');
    assert.equal(
      (await request('POST', '/github/merge', { body: { id: 'PR_21', action: 'ready' } })).status,
      204,
      'reviews have their own rate limit, separate from merges',
    );
    await instance.sql.query('DELETE FROM webchat.rate_limits WHERE key LIKE $1', [`github-review:%`]);
  });

  test('the changed files come page by page with their patches, the head they belong to, and a rate limit (R-40)', async () => {
    const secret = 'const launchCode = 4711;';
    const file = (filename: string, status: string, additions: number, deletions: number, more = {}) => ({ sha: null, filename, status, additions, deletions, changes: additions + deletions, blob_url: 'https://github.com/x', ...more });
    github.state.pull21Files = [
      file('new.ts', 'added', 1, 0, { patch: `@@ -0,0 +1 @@\n+${secret}` }),
      file('old.ts', 'removed', 0, 1, { patch: '@@ -1 +0,0 @@\n-gone' }),
      file('moved.ts', 'renamed', 0, 0, { previous_filename: 'was.ts' }),
      file('logo.png', 'added', 0, 0),
      file('bundle.js', 'modified', 2, 2),
      ...Array.from({ length: 46 }, (_, i) => file(`f${i}.ts`, 'modified', 1, 1, { patch: '@@ -1 +1 @@\n-a\n+b' })),
    ];
    const logged: string[] = [];
    const log = (...line: unknown[]) => void logged.push(inspect(line));
    const silent = { ...config.logger };
    Object.assign(config.logger, { info: log, warn: log, error: log });
    const files = (page: number | string, repo = 'acme/app') => request<PullFilesDTO & { error?: string }>('GET', `/github/pulls/${repo}/21/files?page=${page}`);

    const { status, data } = await files(1);
    assert.equal(status, 200);
    assert.deepEqual([data.head, data.next, data.files.length], [github.state.pull21Head, 2, 50]);
    assert.deepEqual(data.files.slice(0, 5), [
      { path: 'new.ts', from: null, status: 'added', additions: 1, deletions: 0, patch: `@@ -0,0 +1 @@\n+${secret}` },
      { path: 'old.ts', from: null, status: 'removed', additions: 0, deletions: 1, patch: '@@ -1 +0,0 @@\n-gone' },
      { path: 'moved.ts', from: 'was.ts', status: 'renamed', additions: 0, deletions: 0, patch: null },
      { path: 'logo.png', from: null, status: 'added', additions: 0, deletions: 0, patch: null },
      { path: 'bundle.js', from: null, status: 'modified', additions: 2, deletions: 2, patch: null },
    ]);
    github.state.whileListing = () => (github.state.pull21Head = 'd'.repeat(40));
    const second = await files(2);
    github.state.whileListing = () => {};
    assert.deepEqual([second.data.head, second.data.next, second.data.files.map((f) => f.path)], ['d'.repeat(40), null, ['f45.ts']], 'a push while GitHub lists the files shows in the head');
    github.state.pull21Head = 'c'.repeat(40);

    for (const page of ['', '0', '1.5', 'x']) assert.equal((await files(page)).status, 400, `page ${page}`);
    github.state.unseen = ['acme/app'];
    const refused = await files(1);
    assert.deepEqual([refused.status, refused.data], [502, { error: 'GitHub refused it: Not Found.' }]);
    github.state.unseen = [];

    const tables = await instance.sql.query<{ name: string }>("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'webchat'");
    assert.ok(tables.length > 10);
    for (const { name } of tables) {
      assert.deepEqual(await instance.sql.query(`SELECT 1 FROM webchat."${name}" t WHERE t::text LIKE '%launchCode%'`), [], name);
    }
    assert.match(logged.join(), /GitHub refused it: Not Found/);
    assert.ok(!logged.join().includes('launchCode'));
    Object.assign(config.logger, silent);

    await instance.sql.query("UPDATE webchat.rate_limits SET count = 60 WHERE key LIKE 'github-files:%'");
    assert.equal((await files(1)).status, 429);
    await instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'github-files:%'");
  });

  test('details say how every check stands beside whether GitHub would merge (K-159)', async () => {
    const { pulls } = github.state.site;
    const details = async (changes: string[], checks: 'pending' | 'done' | 'none') => {
      pulls.set(30, { id: 'PR_30', changes, checks, state: 'OPEN' });
      const { data } = await request<PullDetailsDTO>('GET', '/github/pulls/acme/site/30');
      return [data.mergeable, data.rollup];
    };
    assert.deepEqual(await details(['base', 'a', 'b'], 'done'), [true, 'failure']);
    assert.deepEqual(await details(['base', 'a'], 'pending'), [true, 'pending']);
    assert.deepEqual(await details(['base', 'a'], 'done'), [true, 'success']);
    assert.deepEqual(await details(['base', 'a'], 'none'), [true, null]);
    pulls.delete(30);
  });

  test('pull requests sent to Land merge one at a time, each tested on the newest main (R-112)', async () => {
    const { main, pulls } = github.state.site;
    pulls.set(31, { id: 'PR_31', changes: ['base', 'a'], checks: 'pending', state: 'OPEN' });
    pulls.set(32, { id: 'PR_32', changes: ['base', 'b'], checks: 'done', state: 'OPEN' });
    const land = (repo: string, number: number, method = 'squash', head = oidOf(pulls.get(number)?.changes ?? [])) => request<{ error: string }>('POST', `/github/pulls/${repo}/${number}/land`, { body: { method, head } });
    const line = async (number: number) => (await request<PullDetailsDTO>('GET', `/github/pulls/acme/site/${number}`)).data.line;
    const mutationsBefore = github.state.mutations.length;
    assert.equal((await land('acme/site', 31, 'octopus')).status, 400);
    assert.equal((await land('acme/site', 31, 'rebase')).data.error, 'The repository does not allow that merge method.');
    assert.equal((await land('acme/app', 21)).data.error, 'Only an open pull request that is ready for review can land.');
    assert.equal((await land('acme/site', 31)).status, 204);
    assert.equal((await land('acme/site', 32)).status, 204);
    assert.deepEqual([await line(31), await line(32)], [0, 1], 'one line for the repository and main, in the order they came');

    await instance.landPulls();
    assert.deepEqual(main, ['base']);
    pulls.get(31)!.checks = 'done';
    await instance.landPulls();
    assert.deepEqual(main, ['base', 'a'], 'the first merges, its checks run on the newest main');
    assert.equal(await line(32), 0);
    await instance.landPulls();
    assert.deepEqual(pulls.get(32)!.changes, ['base', 'a', 'b']);
    await instance.landPulls();
    assert.deepEqual(main, ['base', 'a'], 'main stays green');
    assert.equal(await line(32), null, 'the second left the line');
    const [left] = (await request<GithubDTO>('GET', '/github')).data.events;
    assert.deepEqual([left?.kind, left?.number, left?.detail], ['left_line', 32, 'Its checks failed on the newest main: test.'], 'whoever pressed Land learns why');
    assert.deepEqual(
      github.state.mutations.slice(mutationsBefore).map((m) => [m.field, m.variables]),
      [
        ['mergePullRequest', { id: 'PR_31', method: 'SQUASH', head: oidOf(['base', 'a']) }],
        ['merges', { base: 'change-32', head: 'main' }],
      ],
      'it merges exactly the head whose checks passed, with the token of whoever pressed Land',
    );

    pulls.set(33, { id: 'PR_33', changes: ['base', 'a', 'c'], checks: 'none', state: 'OPEN' });
    assert.equal((await land('acme/site', 33)).status, 204);
    await instance.landPulls();
    assert.equal(await line(33), 0);
    await instance.landPulls(Date.now() + 3 * 60_000);
    assert.deepEqual(main, ['base', 'a', 'c']);
    assert.equal((await land('acme/site', 32)).status, 204);
    assert.equal((await request('DELETE', '/github/pulls/acme/site/32/land')).status, 204);
    assert.equal(await line(32), null);
  });

  test('whoever pressed Land hears that somebody else took it out of the line, and only then (K-422)', async () => {
    const { main, pulls } = github.state.site;
    const changes = [...main, 'd'];
    pulls.set(34, { id: 'PR_34', changes, checks: 'pending', state: 'OPEN' });
    const presser = await addUser('presser', 'Presser');
    const told = async (id: number) => (await instance.sql.query<{ detail: string }>("SELECT detail FROM webchat.github_events WHERE user_id = $1 AND number = 34 AND kind = 'left_line'", [id])).map((e) => e.detail);
    const land = async () => assert.equal((await request('POST', '/github/pulls/acme/site/34/land', { body: { method: 'squash', head: oidOf(changes) } })).status, 204);
    const leave = async () => assert.equal((await request('DELETE', '/github/pulls/acme/site/34/land')).status, 204);
    await land();
    await leave();
    assert.deepEqual(await told(userId), [], 'your own click is no news');
    await land();
    await instance.sql.query('UPDATE webchat.land_line SET user_id = $1 WHERE number = 34', [presser.id]);
    await leave();
    assert.deepEqual(await told(presser.id), ['octo took it out of the line.']);
    await instance.sql.query('DELETE FROM webchat.users WHERE id = $1', [presser.id]);
    pulls.delete(34);
  });

  test('Land merges only the commit its presser saw, or its own merge of the base into it (D-238)', async () => {
    const { site } = github.state;
    const add = (number: number, changes: string[], fork = false) => {
      site.pulls.set(number, { id: `PR_${number}`, changes, checks: 'done', state: 'OPEN', fork });
      return site.pulls.get(number)!;
    };
    const land = async (number: number, head: string) => (await request<{ error?: string } | undefined>('POST', `/github/pulls/acme/site/${number}/land`, { body: { method: 'squash', head } })).data?.error;
    const why = async (number: number) => (await request<GithubDTO>('GET', '/github')).data.events.find((e) => e.kind === 'left_line' && e.number === number)?.detail;
    const pushed = 'Someone pushed to it after you pressed Land. Look at the new commits, then press Land again.';
    const merged = [...site.main];

    const late = add(41, [...site.main, 'd']);
    const seen = oidOf(late.changes);
    late.changes.push('evil');
    assert.equal(await land(41, seen), 'Someone pushed to it since you opened it. Open it again to see the new commits.');
    assert.match((await land(41, 'main'))!, /Reload/);
    late.changes.pop();
    assert.equal(await land(41, seen), undefined);
    late.changes.push('evil');
    await instance.landPulls();
    assert.equal(await why(41), pushed);

    const raced = add(42, ['base', 'e']);
    assert.equal(await land(42, oidOf(raced.changes)), undefined);
    site.beforeMerge = () => void raced.changes.push('evil');
    await instance.landPulls();
    site.beforeMerge = () => {};
    assert.equal(await why(42), pushed, 'a push just before the update is not taken for its own');

    const updated = add(43, ['base', 'f']);
    assert.equal(await land(43, oidOf(updated.changes)), undefined);
    await instance.landPulls();
    const own = [...updated.changes];
    updated.changes = ['base', 'f'];
    await instance.landPulls();
    assert.equal(await why(43), undefined, 'GitHub may show the head from before the update for a moment');
    updated.changes = [...own, 'evil'];
    await instance.landPulls(Date.now() + 3 * 60_000);
    assert.equal(await why(43), pushed);

    const fork = add(44, ['base', 'g'], true);
    assert.equal(await land(44, oidOf(fork.changes)), undefined);
    await instance.landPulls();
    assert.equal(await why(44), 'It comes from a fork and is behind main. Update its branch, then press Land again.');
    assert.deepEqual(site.main, merged);
  });

  test('a pull request keeps its place in the line through a passing trouble at GitHub (K-453)', async () => {
    const { state } = github;
    const changes = [...state.site.main, 'k'];
    state.site.pulls.set(45, { id: 'PR_45', changes, checks: 'pending', state: 'OPEN' });
    await instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'github-merge:%'");
    assert.equal((await request('POST', '/github/pulls/acme/site/45/land', { body: { method: 'squash', head: oidOf(changes) } })).res.status, 204);
    const waits = async (trouble: typeof state.trouble) => {
      state.trouble = trouble;
      await instance.landPulls().finally(() => (state.trouble = undefined));
      return (await request<PullDetailsDTO>('GET', '/github/pulls/acme/site/45')).data.line === 0;
    };
    assert.ok(await waits({ status: 200, body: { errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded for user ID 4242.' }] } }));
    assert.ok(await waits({ status: 200, body: { data: null, errors: [{ message: 'Something went wrong while executing your query. This may be the result of a timeout.' }] } }));
    state.site.main.push('l');
    const limited = { message: 'You have exceeded a secondary rate limit.' };
    const { fetch } = globalThis;
    const merges = async (status: number, headers?: Record<string, string>) => {
      globalThis.fetch = async (url, init) => (String(url).endsWith('/merges') ? new Response(JSON.stringify(limited), { status, headers }) : fetch(url, init));
      return waits(undefined).finally(() => (globalThis.fetch = fetch));
    };
    assert.ok(await merges(403, { 'retry-after': '60' }));
    assert.ok(await merges(403, { 'x-ratelimit-remaining': '0' }));
    assert.ok(await merges(429));
    assert.ok(!(await merges(403)), 'a refusal still takes it out');
    state.site.main.pop();
  });

  describe('Land decides from every check of the commit (K-293)', () => {
    let number = 50;
    const send = async (rollup?: SitePull['rollup']) => {
      const { site } = github.state;
      const changes = [...site.main, `h${++number}`];
      site.pulls.set(number, { id: `PR_${number}`, changes, checks: rollup ? 'done' : 'none', state: 'OPEN', rollup });
      await instance.sql.query("DELETE FROM webchat.rate_limits WHERE key LIKE 'github-merge:%'");
      const { status } = (await request('POST', `/github/pulls/acme/site/${number}/land`, { body: { method: 'squash', head: oidOf(changes) } })).res;
      assert.equal(status, 204);
    };
    const look = async (now?: number) => {
      await instance.landPulls(now);
      if (github.state.site.pulls.get(number)!.state === 'MERGED') return 'merged';
      const { data } = await request<PullDetailsDTO>('GET', `/github/pulls/acme/site/${number}`);
      if (data.line !== null) return 'waits';
      return (await request<GithubDTO>('GET', '/github')).data.events.find((e) => e.kind === 'left_line' && e.number === number)?.detail;
    };
    const sixty = (conclusion: string | null) => ({ state: conclusion ?? 'PENDING', contexts: Array.from({ length: 60 }, (_, i) => run(`check ${i + 1}`, i === 57 ? conclusion : 'SUCCESS')) });

    test('a failed 58th of 60 checks takes it out of the line', async () => {
      await send(sixty('FAILURE'));
      const { data } = await request<PullDetailsDTO>('GET', `/github/pulls/acme/site/${number}`);
      assert.deepEqual([data.checks.length, data.checksTotal], [50, 60], 'the details know how many they leave out');
      assert.equal(await look(), 'Its checks failed on the newest main.');
    });

    test('a running 58th of 60 checks holds it until it passes', async () => {
      await send(sixty(null));
      assert.equal(await look(), 'waits');
      github.state.site.pulls.get(number)!.rollup = sixty('SUCCESS');
      assert.equal(await look(), 'merged');
    });

    // Each state is what GitHub gives a commit with these checks, as measured on public repositories.
    for (const [state, contexts, answer] of [
      ['SUCCESS', [run('test', 'SUCCESS')], 'merged'],
      ['SUCCESS', [run('test', 'SUCCESS'), run('docs', 'SKIPPED'), run('size', 'NEUTRAL')], 'merged'],
      ['SUCCESS', [run('docs', 'SKIPPED')], 'merged'],
      ['PENDING', [run('test', 'SUCCESS'), run('lint', null)], 'waits'],
      ['PENDING', [run('test', 'SUCCESS'), { __typename: 'StatusContext', context: 'deploy', state: 'PENDING', targetUrl: null }], 'waits'],
      ['FAILURE', [run('test', 'FAILURE'), run('lint', null), run('docs', 'CANCELLED')], 'Its checks failed on the newest main: test, docs.'],
      ['FAILURE', [run('test', 'ACTION_REQUIRED')], 'Its checks failed on the newest main: test.'],
      ['FAILURE', [run('test', 'SUCCESS'), { __typename: 'StatusContext', context: 'deploy', state: 'ERROR', targetUrl: null }], 'Its checks failed on the newest main: deploy.'],
    ] as const) {
      test(`${contexts.map((c) => ('name' in c ? (c.conclusion ?? 'running') : c.state).toLowerCase()).join(' + ')}: ${answer}`, async () => {
        await send({ state, contexts: [...contexts] });
        assert.equal(await look(), answer);
        assert.equal((await request('DELETE', `/github/pulls/acme/site/${number}/land`)).status, 204);
      });
    }

    test('a listed check that failed or runs counts, even if the rollup called it a success', async () => {
      await send({ state: 'SUCCESS', contexts: [run('test', 'TIMED_OUT')] });
      assert.equal(await look(), 'Its checks failed on the newest main: test.');
      await send({ state: 'SUCCESS', contexts: [run('test', null)] });
      assert.equal(await look(), 'waits');
      assert.equal((await request('DELETE', `/github/pulls/acme/site/${number}/land`)).status, 204);
    });

    test('no checks at all hold it for two minutes', async () => {
      await send();
      assert.equal(await look(), 'waits');
      assert.equal(await look(Date.now() + 3 * 60_000), 'merged');
    });
  });

  test('disconnecting deletes the token and revokes the grant on GitHub', async () => {
    const { data } = await request<GithubDTO>('DELETE', '/github');
    assert.equal(data.account, null);
    assert.equal((await instance.sql.query('SELECT 1 FROM webchat.github_accounts')).length, 0);
    assert.equal((await instance.sql.query('SELECT 1 FROM webchat.github_events')).length, 0);
    assert.deepEqual(github.state.revoked, [
      {
        authorization: `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`,
        body: { access_token: TOKEN },
      },
    ]);
  });

  test('deleting the account revokes the grant on GitHub too', async () => {
    const erin = await addUser('erin', 'Erin');
    const { res } = await request('GET', '/github/connect', { headers: { cookie: erin.cookie } });
    const authorize = new URL(res.headers.get('location')!);
    github.state.challenge = authorize.searchParams.get('code_challenge')!;
    const stateCookie = res.headers.get('set-cookie')!.split(';')[0]!;
    const callback = await request('GET', `/github/callback?code=good-code&state=${authorize.searchParams.get('state')}`, {
      headers: { cookie: `${erin.cookie}; ${stateCookie}` },
    });
    assert.equal(callback.res.headers.get('location'), '/?github=connected');
    github.state.revoked.length = 0;

    assert.equal((await request('DELETE', '/auth/account', { headers: { cookie: erin.cookie } })).status, 204);
    assert.equal((await instance.sql.query('SELECT 1 FROM webchat.github_accounts WHERE user_id = $1', [erin.id])).length, 0);
    assert.deepEqual(
      github.state.revoked.map((r) => r.body),
      [{ access_token: TOKEN }],
    );
  });
});

describe('comparing two polls', () => {
  const pull = (overrides: Partial<PullRequestDTO>): PullRequestDTO => ({
    id: 'PR_1',
    repo: 'acme/app',
    number: 1,
    title: 'Add login page',
    url: 'https://github.com/acme/app/pull/1',
    author: 'octo',
    draft: false,
    review: null,
    checks: null,
    conflicts: false,
    comments: 0,
    additions: 1,
    deletions: 0,
    updatedAt: 0,
    ...overrides,
  });
  const lists = (authored: PullRequestDTO[], reviewRequested: PullRequestDTO[] = []): PullListsDTO => ({ authored, reviewRequested });

  test('checks passing after a failure, and new conflicts, are reported once', () => {
    const before = lists([pull({ checks: 'failure' })]);
    const after = lists([pull({ checks: 'success', conflicts: true })]);
    assert.deepEqual(comparePulls(before, after, 'octo').events.map((e) => e.kind), ['checks_passed', 'conflicts']);
    assert.deepEqual(comparePulls(after, after, 'octo').events, []);
  });

  test('checks that appear and pass between polls are not news, and a new pull request of one’s own is not either', () => {
    const before = lists([pull({ checks: null })]);
    const after = lists([pull({ checks: 'success' }), pull({ id: 'PR_2', number: 2 })]);
    assert.deepEqual(comparePulls(before, after, 'octo').events, []);
  });

  test('lists stored before comment-only reviews were counted make no event of the old ones (R-015)', () => {
    const after = lists([pull({ commentReviews: 1, commentReviewers: ['alice'] })]);
    assert.deepEqual(comparePulls(lists([pull({})]), after, 'octo').events, []);
  });

  test('pull requests that leave the open list are handed back to look up', () => {
    const before = lists([pull({}), pull({ id: 'PR_2', number: 2 })]);
    assert.deepEqual(comparePulls(before, lists([pull({})]), 'octo').left.map((p) => p.id), ['PR_2']);
  });
});
