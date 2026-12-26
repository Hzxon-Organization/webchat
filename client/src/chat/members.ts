import { api, ApiError } from '../api';
import { keyring } from '../e2ee/keyring';
import { actions, channelsOf, store } from '../store';
import { adoptConversation, asMade, currentLookup, ensureChatKey, firstChatKey, keyRecipient, meId, reloadAll, syncNow } from './core';

export async function createProject(name: string, memberIds: number[]): Promise<number> {
  const state = store.get();
  const members = [
    { id: meId, name: 'You', keys: keyring.myKeys() },
    ...memberIds.map((id) => ({ id, name: state.users[id]?.displayName ?? 'Someone', keys: state.users[id]?.keys ?? null })),
  ];
  const key = await firstChatKey(members, { type: 'channel', projectId: null });
  const { project, channel } = await api.createProject({ name, memberIds, key });
  asMade(channel, key);
  actions.upsertProject(project);
  return adoptConversation(channel);
}

const teamIds = (projectId: number) => store.get().projects[projectId]?.memberIds ?? [];

export async function retryIfStale<T>(work: () => Promise<T>, listed: () => number[] = () => []): Promise<T> {
  const before = listed();
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof ApiError && (error.code === 'stale_project' || error.code === 'stale_group'))) throw error;
    await reloadAll();
    if (listed().some((id) => !before.includes(id))) throw new Error('Someone was added just now. Check who is listed, then try again.');
    return work();
  }
}

export function createChannel(projectId: number, name: string): Promise<number> {
  return retryIfStale(async () => {
    const project = store.get().projects[projectId];
    if (!project || !Number.isInteger(projectId)) throw new Error('Team not found.');
    const key = await firstChatKey(project.memberIds.map(keyRecipient), { type: 'channel', projectId });
    return adoptConversation(asMade(await api.createChannel(projectId, { name, key }), key));
  }, () => teamIds(projectId));
}

export function addProjectMembers(projectId: number, userIds: number[]): Promise<void> {
  return retryIfStale(async () => {
    const keyed = channelsOf(store.get(), projectId).filter((c) => c.keyId);
    await Promise.all(keyed.map((c) => ensureChatKey(c.id)));
    const state = store.get();
    const keysOf = currentLookup();
    const recipients = userIds.map((id) => ({
      id,
      name: state.users[id]?.displayName ?? 'Someone',
      keys: state.users[id]?.keys ?? null,
    }));
    const channels = channelsOf(state, projectId);
    const channelKeys = await Promise.all(
      channels.map(async (c) => ({
        conversationId: c.id,
        keyId: c.keyId ?? '',
        wrappedKeys: await keyring.shareChatKey(c, keysOf, recipients),
      })),
    );
    actions.upsertProject(await api.addProjectMembers(projectId, { userIds, channelKeys }));
    void syncNow();
  });
}

const leavesWith = (userId: number, id: number) => id === userId || store.get().users[id]?.agentOwner === userId;

export function removeProjectMember(projectId: number, userId: number): Promise<void> {
  return retryIfStale(async () => {
    const state = store.get();
    const project = state.projects[projectId];
    if (!project) throw new Error('Team not found.');
    if (!project.memberIds.includes(userId)) return;
    const keysOf = currentLookup();
    const staying = project.memberIds.filter((id) => !leavesWith(userId, id)).map(keyRecipient);
    const channels = channelsOf(state, projectId);
    const rotated = await Promise.all(
      channels.map(async (c) => ({ conversationId: c.id, ...(await keyring.rotateChatKey(c, keysOf, staying)) })),
    );
    const channelKeys = rotated.map(({ conversationId, input }) => ({ conversationId, ...input }));
    actions.upsertProject(await api.removeProjectMember(projectId, userId, { channelKeys }));
    await Promise.all(rotated.map(({ conversationId, input, key }) => keyring.remember(conversationId, input.keyId, key)));
    void syncNow();
  }, () => teamIds(projectId));
}

export function addGroupMembers(conversationId: number, userIds: number[]): Promise<void> {
  return retryIfStale(async () => {
    if (store.get().conversations[conversationId]?.keyId) await ensureChatKey(conversationId);
    const conversation = store.get().conversations[conversationId];
    if (!conversation) throw new Error('Group not found.');
    const key = conversation.keyId
      ? {
          keyId: conversation.keyId,
          wrappedKeys: await keyring.shareChatKey(conversation, currentLookup(), userIds.map(keyRecipient)),
        }
      : null;
    await adoptConversation(await api.addGroupMembers(conversationId, { userIds, key }));
    void syncNow();
  });
}

export function removeGroupMember(conversationId: number, userId: number): Promise<void> {
  return retryIfStale(async () => {
    const conversation = store.get().conversations[conversationId];
    if (!conversation) throw new Error('Group not found.');
    if (!conversation.members.some((m) => m.userId === userId)) return;
    const staying = conversation.members.filter((m) => !leavesWith(userId, m.userId)).map((m) => keyRecipient(m.userId));
    const rotated = conversation.keyId
      ? await keyring.rotateChatKey(conversation, currentLookup(), staying)
      : null;
    await adoptConversation(
      await api.removeGroupMember(conversationId, userId, { key: rotated?.input ?? null }),
      rotated ? { id: conversationId, keyId: rotated.input.keyId, key: rotated.key } : undefined,
    );
    void syncNow();
  }, () => store.get().conversations[conversationId]?.members.map((m) => m.userId) ?? []);
}

export async function leaveProject(projectId: number) {
  await api.leaveProject(projectId);
  actions.dropProject(projectId);
  void syncNow();
}

export async function setMuted(conversationId: number, muted: boolean) {
  actions.setMuted(conversationId, muted);
  try {
    await api.setMuted(conversationId, muted);
  } catch (error) {
    actions.setMuted(conversationId, !muted);
    actions.addToast({ conversationId, title: muted ? 'Not muted' : 'Not unmuted', body: (error as Error).message });
  }
}

export async function leaveGroup(conversationId: number) {
  await api.leaveGroup(conversationId);
  actions.dropConversation(conversationId);
  void syncNow();
}

export async function handOverProject(projectId: number, userId: number) {
  actions.upsertProject(await api.handOverProject(projectId, { userId }));
  void syncNow();
}

export async function handOverGroup(conversationId: number, userId: number) {
  await adoptConversation(await api.handOverGroup(conversationId, { userId }));
  void syncNow();
}

export async function deleteProject(projectId: number) {
  await api.deleteProject(projectId);
  actions.dropProject(projectId);
  void syncNow();
}

export async function deleteChannel(projectId: number, conversationId: number) {
  await api.deleteChannel(projectId, conversationId);
  actions.dropConversation(conversationId);
  void syncNow();
}

export async function deleteGroup(conversationId: number) {
  await api.deleteGroup(conversationId);
  actions.dropConversation(conversationId);
  void syncNow();
}
