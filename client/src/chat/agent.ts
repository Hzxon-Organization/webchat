import { keyFingerprint, openPicks, openReplaces, pairingId, pairingProof, permitHash } from '../../../shared/e2ee';
import { LIMITS, type BotCommand, type CardNoteDTO, type PullCardDTO, type PullRequestDTO, type AskDTO, type CardAskDTO, type ClonePick, type ForkDTO, type PromptDTO, type PermitDTO, type PairingPick, type PermissionMode, type PublicKeysDTO, type RunDTO, type RunRequest, type ScheduleDTO, type SetupChoice, type UserDTO } from '../../../shared/types';
import { api } from '../api';
import { keyring, type ChatMessage } from '../e2ee/keyring';
import type { Card } from '../../../shared/board';
import { agentChats, ownAgents, sessionCodes, tickedSkills } from '../agents';
import { actions, docOf, otherMemberId, senderName, store } from '../store';
import type { Attachment } from '../files';
import { checkKeys, currentLookup, loadChat, loadFirst, loadRest, meId, newClientId, reloadAll, sendContent, startDirectChat, syncNow, uploadAll } from './core';
import { addProjectMembers } from './members';

export async function requestRun(docId: string, card: Card, runtime: UserDTO, repo: string, hash: string, harness?: string, controls: Pick<RunRequest, 'model' | 'effort' | 'mode'> = {}) {
  const conversationId = await startDirectChat(runtime.id);
  const id = `${card.kind}-${card.number}`;
  const state = store.get();
  const code = sessionCodes(state)?.next(state.conversations[docOf(state, docId)?.conversationId ?? -1]?.projectId);
  const run: RunRequest = { kind: 'request', card: id, title: card.title.slice(0, LIMITS.runNoteLength), docId, section: card.id, runtime: runtime.id, sentAt: Date.now(), repo, hash, was: card.status, asks: true, events: true, ...(harness && { harness }), ...controls, ...(code && { code }) };
  const clientId = newClientId();
  void sendContent(conversationId, { text: `Run ${id}: ${card.title}`, run }, false, clientId);
  return clientId;
}

export function askFix(conversationId: number, request: number, note: string, review?: number) {
  const fix: RunDTO = { kind: 'fix', request, sentAt: Date.now() };
  if (note.trim()) fix.note = note.trim();
  if (review !== undefined) fix.review = review;
  return sendContent(conversationId, { text: note.trim() || (review === undefined ? 'Go.' : 'Let the agent fix it.'), run: fix }, false);
}

export function askClone(conversationId: number, repo: string, waiting: { request: number } | { to: string }, pick?: ClonePick) {
  const sentAt = Date.now();
  const where = pick ? { pick } : {};
  const asked = 'request' in waiting ? { run: { kind: 'clone' as const, request: waiting.request, repo, sentAt, ...where } } : { prompt: { kind: 'clone' as const, to: waiting.to, repo, sentAt, ...where } };
  return sendContent(conversationId, { text: pick === 'checkout' ? `Use my folder for ${repo}` : `Clone ${repo}`, ...asked }, false);
}

export async function askAgent(agentId: number, project: number | undefined, repo: string | undefined, question: string, { harness, own, card, resume, model, effort, mode, workspace, worktree, fork, attachments = [] }: { harness?: string; own?: true; card?: CardAskDTO; resume?: string; model?: string; effort?: string; mode?: PermissionMode; workspace?: string; worktree?: true; fork?: ForkDTO; attachments?: Attachment[] } = {}) {
  const conversationId = await startDirectChat(agentId);
  const clientId = newClientId();
  const files = await uploadAll(conversationId, attachments);
  const approver = project && store.get().projects[project]?.ownerId;
  const skills = approver ? tickedSkills(store.get(), project, approver) : [];
  const code = sessionCodes(store.get())?.next(project, workspace);
  void sendContent(conversationId, { text: question.trim(), prompt: { kind: 'prompt', sentAt: Date.now(), asks: true, events: true, ...(code && { code }), ...(project && { project }), ...(skills.length && { skills, approver }), ...(repo && { repo }), ...(workspace && { workspace }), ...(worktree && { worktree }), ...(fork && { fork }), ...(harness && { harness }), ...(own && { own }), ...(card && { card }), ...(resume && { resume }), ...(model && { model }), ...(effort && { effort }), ...(mode && { mode }), ...(files.length > 0 && { files }) } }, false, clientId);
  return clientId;
}

export async function answerPermit(conversationId: number, question: ChatMessage & { permit: Extract<PermitDTO, { kind: 'question' }> }, decision: 'once' | 'run' | 'deny', answers?: string[]) {
  const { questions } = question.permit;
  const permit: PermitDTO = { kind: 'answer', to: question.clientId!, decision, ...(answers && { answers }), seen: await permitHash(question.permit), sentAt: Date.now() };
  const word = { once: 'Allow it', run: 'Allow it for this run', deny: questions ? 'Skip it' : 'Deny it' }[decision];
  const text = questions && answers ? answers.map((a, i) => (answers.length > 1 && questions[i]!.header ? `${questions[i]!.header}: ${a}` : a)).join('\n') : word;
  return sendContent(conversationId, { text, permit }, false);
}

export async function askSetup(agentId: number, choice?: SetupChoice) {
  const conversationId = await startDirectChat(agentId);
  const clientId = newClientId();
  const text = choice ? 'Change what your runs load from my Claude setup' : 'What do your runs load from my Claude setup?';
  void sendContent(conversationId, { text, setup: { sentAt: Date.now(), ...(choice && { choice }) } }, false, clientId);
  return clientId;
}

export async function askSessions(agentId: number, repo: string) {
  const conversationId = await startDirectChat(agentId);
  const clientId = newClientId();
  void sendContent(conversationId, { text: `Sessions from my terminal in ${repo}`, sessions: { repo, sentAt: Date.now() } }, false, clientId);
  return clientId;
}

export async function askFiles(agentId: number, where: { repo?: string; workspace?: string }) {
  const conversationId = await startDirectChat(agentId);
  const clientId = newClientId();
  void sendContent(conversationId, { text: 'Files and commands for the box', files: { ...where, sentAt: Date.now() } }, false, clientId);
  return clientId;
}

export function askChanges(conversationId: number, to: string, file?: string) {
  const clientId = newClientId();
  void sendContent(conversationId, { text: file ? `Show the changes in ${file}` : 'Show what this chat changed', changes: { to, ...(file && { file }), sentAt: Date.now() } }, false, clientId);
  return clientId;
}

export function answerAsk(conversationId: number, to: string, request: Extract<AskDTO, { step: 'request' }>, step: 'approve' | 'decline') {
  const sentAt = Date.now();
  const ask: AskDTO = step === 'decline' ? { kind: request.kind, step, to, sentAt } : request.kind === 'link' ? { kind: 'link', step, to, sentAt } : { kind: 'connect', step, to, sentAt, repo: request.repo, folder: request.folder };
  return sendContent(conversationId, { text: step === 'approve' ? 'Approve it' : 'Decline it', ask }, false);
}

export async function makeProject(agentId: number, project: { workspace: string; name: string; also: string[] }) {
  await sendContent(await startDirectChat(agentId), { text: `Make the project ${project.name}`, project: { ...project, sentAt: Date.now() } }, false);
}

export async function pickFolder(agentId: number) {
  await sendContent(await startDirectChat(agentId), { text: 'Choose a folder on this machine', pick: { sentAt: Date.now() } }, false);
}

export async function tellAgent(conversationId: number, to: string, kind: 'reply' | 'cancel', text: string, extra: ReplyExtra = {}, attachments: Attachment[] = []) {
  const files = await uploadAll(conversationId, attachments);
  const prompt: PromptDTO = kind === 'reply' ? { kind, to, sentAt: Date.now(), ...extra, ...(files.length > 0 && { files }) } : { kind, to, sentAt: Date.now() };
  return sendContent(conversationId, { text: text.trim(), prompt }, false);
}

export function sendNow(conversationId: number, to: string, message: string) {
  return sendContent(conversationId, { text: 'Send it into the running turn', prompt: { kind: 'steer', to, message, sentAt: Date.now() } }, false);
}

export function askPublish(conversationId: number, to: string, title: string, text: string) {
  return sendContent(conversationId, { text, prompt: { kind: 'publish', to, title, sentAt: Date.now() } }, false);
}

export type ReplyExtra = Partial<Pick<Extract<PromptDTO, { kind: 'reply' }>, 'card' | 'model' | 'effort' | 'mode' | 'handover' | 'startAt'>>;

export function noteAdded(conversationId: number, to: string, draft: string, card: string) {
  return sendContent(conversationId, { text: `Added ${card} to the board.`, added: { to, draft, card } }, false);
}

export function noteDismissed(conversationId: number, to: string, title: string) {
  return sendContent(conversationId, { text: `Dismissed the proposal ${title}.`, dismissed: { to } }, false);
}

export function noteSettled(conversationId: number, to: string, title: string, on: boolean) {
  return sendContent(conversationId, { text: `${on ? 'Settled' : 'Unsettled'} ${title}.`, dismissed: { to, ...(!on && { undo: true as const }) } }, false);
}

export function noteRenamed(conversationId: number, to: string, title: string) {
  return sendContent(conversationId, { text: title ? `Renamed the chat to ${title}.` : "Removed the chat's name.", mark: { to, title } }, false);
}

export function notePinned(conversationId: number, to: string, pinned: boolean) {
  return sendContent(conversationId, { text: `${pinned ? 'Pinned' : 'Unpinned'} the chat.`, mark: { to, pinned } }, false);
}

export function noteSnoozed(conversationId: number, to: string, until: number) {
  return sendContent(conversationId, { text: until ? 'Snoozed the chat.' : "Ended the chat's snooze.", mark: { to, until } }, false);
}

export async function noteLink(agentId: number, workspace: string, team: number, on: boolean, text: string) {
  await sendContent(await startDirectChat(agentId), { text, link: { workspace, team, on } }, false);
}

export async function noteUse(agentId: number, team: number, skill: string, on: boolean, text: string) {
  const approver = store.get().projects[team]?.ownerId;
  await sendContent(await startDirectChat(agentId), { text, use: { team, skill, on, approver } }, false);
}

export async function tellBots(agentId: number, order: BotCommand, text: string) {
  await sendContent(await startDirectChat(agentId), { text, bot: { ...order, sentAt: Date.now() } }, false);
}

export async function tellSchedule(agentId: number, schedule: ScheduleDTO, text: string) {
  await sendContent(await startDirectChat(agentId), { text, schedule }, false);
}

export function sendCardNote(conversationId: number, card: CardNoteDTO, text: string) {
  return sendContent(conversationId, { text, card }, false);
}

export function cancelRun(request: ChatMessage & { run: RunRequest }) {
  const text = `Cancel ${request.run.card} with ${senderName(store.get().users, request.run.runtime)}`;
  return sendContent(request.conversationId, { text, run: { kind: 'cancel', request: request.id } }, false);
}

export async function removeAgent(agent: UserDTO) {
  await api.removeAgent(agent.id);
  await keyring.dropAgent(agent.id);
  void syncNow().then(checkKeys).catch(() => undefined);
}

export async function pairingKeys(code: string): Promise<{ keys: PublicKeysDTO; picks: PairingPick[]; replaces?: UserDTO } | null> {
  const pairing = await api.pairing(await pairingId(code));
  if (!pairing) return null;
  if (pairing.proof !== (await pairingProof(code, pairing.keys))) throw new Error('These keys did not come with the code. Close this window and make a new code.');
  const old = pairing.replaces && (await openReplaces(code, pairing.keys, pairing.replaces));
  const replaces = old ? ownAgents(store.get().users, store.get().me?.id).find((agent) => agent.id === old) : undefined;
  return { keys: pairing.keys, picks: pairing.picks ? await openPicks(code, pairing.keys, pairing.picks) : [], ...(replaces && { replaces }) };
}

export async function connectAgent(code: string, keys: PublicKeysDTO, displayName: string, projectIds: number[]) {
  const proof = await pairingProof(code, keys, { id: meId, keys: keyring.myKeys() });
  const agent = await api.approvePairing(await pairingId(code), { displayName, proof });
  if (agent.keys?.dh !== keys.dh || agent.keys.sign !== keys.sign) throw new Error('The server made the agent’s account with other keys.');
  if (!(await keyring.isNew(agent))) throw new Error('The server gave the agent an account that this browser already knows.');
  await keyring.trust(agent);
  await confirmAgent(agent.id);
  await reloadAll();
  for (const projectId of projectIds) await addProjectMembers(projectId, [agent.id]);
  await startDirectChat(agent.id).catch(() => undefined);
  return agent;
}

export async function replaceAgent(old: UserDTO, agentId: number) {
  await new Promise<void>((resolve) => {
    const look = () => {
      if (store.get().users[agentId]?.lastSeen == null) return;
      stop();
      resolve();
    };
    const stop = store.subscribe(look);
    look();
  });
  await removeAgent(old);
}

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

export async function verifyKeys(user: UserDTO) {
  await keyring.verify(user);
  await trustKeys(user);
}

const checkedCodes = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('webchat-checked-codes');
checkedCodes?.addEventListener('message', () => {
  if (store.get().me) afterCheck().catch(() => undefined);
});

async function afterCheck() {
  await checkKeys();
  for (const message of await keyring.reopen(store.get().conversations, currentLookup())) actions.addMessage(message, false);
  for (const { id } of agentChats(store.get())) void loadFirst(id).then(() => loadRest(id)).catch(() => undefined);
}

export async function confirmAgent(id: number) {
  const chat = Object.values(store.get().conversations).find((c) => otherMemberId(c, meId) === id);
  await keyring.keepAgent(id);
  if (chat) await loadChat(chat.id);
  checkedCodes?.postMessage(null);
  await afterCheck();
}

export async function trustKeys(user: UserDTO) {
  await keyring.trust(user);
  checkedCodes?.postMessage(null);
  await afterCheck();
  if (!user.keys) return;
  const trust = { user: user.id, fingerprint: await keyFingerprint(user.keys), sentAt: Date.now() };
  for (const agent of ownAgents(store.get().users, meId)) {
    await sendContent(await startDirectChat(agent.id), { text: `I checked ${user.displayName}’s security code.`, trust }, false);
  }
}
