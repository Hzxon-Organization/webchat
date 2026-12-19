import { describeGithubCard, readGithubCard } from '../shared/github.js';
import { showsEveryPush, type ConversationDTO, type MessageDTO, type ProjectDTO, type PushPayload } from '../shared/types.js';
import type { Config } from './config.js';
import { isAttentive, type Db, type UserRow } from './db.js';
import type { Push } from './push.js';

function preview(text: string, length = 180): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > length ? `${flat.slice(0, length - 1)}…` : flat;
}

/** Push services cap payloads near 4 KB; leave room for encryption overhead. */
const MAX_PAYLOAD_BYTES = 3000;

async function chatName(db: Db, conversation: ConversationDTO, sender: UserRow | null) {
  if (conversation.type === 'direct') return sender?.display_name ?? 'Direct chat';
  if (conversation.type === 'group') return conversation.title ?? 'Group';
  const project = conversation.projectId === null ? undefined : await db.getProject(conversation.projectId);
  return `#${conversation.title ?? 'channel'}${project ? ` · ${project.name}` : ''}`;
}

function plainText(message: MessageDTO): string {
  if (message.kind !== 'github') return preview(message.body);
  const card = readGithubCard(message.body);
  return card ? preview(`GitHub: ${describeGithubCard(card)}`) : 'GitHub';
}

async function payloadFor(
  db: Db,
  recipientId: number,
  message: MessageDTO,
  conversation: ConversationDTO,
  sender: UserRow | null,
) {
  const isGroup = conversation.type !== 'direct';
  const name = await chatName(db, conversation, sender);
  if (message.kind === 'reaction' || message.kind === 'sync' || (conversation.muted && !message.urgent)) {
    const kind = message.kind === 'reaction' ? 'reaction' : 'sync';
    const payload: PushPayload = {
      kind,
      title: name,
      body: kind === 'reaction' ? `${sender?.display_name ?? 'Someone'} reacted to a message` : '',
      bodyPrefix: '',
      urgent: false,
      tag: `${kind}-${conversation.id}`,
      conversationId: conversation.id,
      messageId: null,
      senderId: sender?.id ?? null,
      clientId: null,
      envelope: null,
      unreadTotal: null,
      sentAt: message.createdAt,
      url: null,
    };
    return payload;
  }
  const payload: PushPayload = {
    kind: 'message',
    title: message.urgent ? `URGENT from ${name}` : name,
    body: message.envelope ? '' : plainText(message),
    bodyPrefix: isGroup && sender ? `${sender.display_name}: ` : '',
    urgent: message.urgent,
    tag: message.urgent ? `urgent-${message.id}` : `chat-${conversation.id}`,
    conversationId: conversation.id,
    messageId: message.id,
    senderId: sender?.id ?? null,
    clientId: message.clientId,
    envelope: message.envelope,
    unreadTotal: await db.unreadTotal(recipientId),
    sentAt: message.createdAt,
    url: null,
  };
  if (new TextEncoder().encode(JSON.stringify(payload)).length > MAX_PAYLOAD_BYTES) payload.envelope = null;
  return payload;
}

export async function notifyNewMessage(db: Db, push: Push, config: Config, message: MessageDTO, sender: UserRow | null) {
  if (message.kind === 'events') return;
  const memberIds = await db.memberIds(message.conversationId);
  await Promise.all(
    memberIds
      .filter((id) => id !== sender?.id)
      .map(async (recipientId) => {
        const [recipient, conversation] = await Promise.all([
          db.getUser(recipientId),
          db.conversationFor(recipientId, message.conversationId),
        ]);
        if (!recipient || !conversation) return;
        const payload = await payloadFor(db, recipientId, message, conversation, sender);
        if (isAttentive(recipient)) {
          const endpoint = recipient.attentive_endpoint;
          // Safari would count this push as silent and revoke the subscription (D-047). Its tab
          // checks in every few seconds instead, as a tab without push does. Urgent ones still go:
          // the service worker shows those as notifications.
          if (endpoint && (message.urgent || !showsEveryPush(endpoint))) await push.sendToUser(recipientId, payload, endpoint);
          return;
        }
        if (payload.kind !== 'reaction' && payload.kind !== 'sync') await push.sendToUser(recipientId, payload);
      }),
  ).catch((error: unknown) => config.logger.error('Push delivery failed', error));
}

export async function ringUrgent(db: Db, push: Push): Promise<number> {
  const rang = await Promise.all(
    (await db.urgentRings()).map(async ({ recipientId, message }) => {
      const [recipient, conversation, sender] = await Promise.all([
        db.getUser(recipientId),
        db.conversationFor(recipientId, message.conversationId),
        message.senderId === null ? undefined : db.getUser(message.senderId),
      ]);
      if (!recipient || !conversation || isAttentive(recipient)) return false;
      await push.sendToUser(recipientId, await payloadFor(db, recipientId, message, conversation, sender ?? null));
      return true;
    }),
  );
  return rang.filter(Boolean).length;
}

async function notifyAdded(
  push: Push,
  config: Config,
  invite: Pick<PushPayload, 'kind' | 'title' | 'body' | 'tag' | 'conversationId'>,
  adder: UserRow,
  userIds: number[],
) {
  const payload: PushPayload = {
    ...invite,
    bodyPrefix: '',
    urgent: false,
    messageId: null,
    senderId: adder.id,
    clientId: null,
    envelope: null,
    unreadTotal: null,
    sentAt: Date.now(),
    url: null,
  };
  await Promise.all(userIds.map((id) => push.sendToUser(id, payload))).catch((error: unknown) =>
    config.logger.error('Push delivery failed', error),
  );
}

export function notifyAddedToProject(
  push: Push,
  config: Config,
  project: ProjectDTO,
  channelId: number | null,
  adder: UserRow,
  userIds: number[],
) {
  const invite = {
    kind: 'project' as const,
    title: project.name,
    body: `${adder.display_name} added you to this team.`,
    tag: `project-${project.id}`,
    conversationId: channelId,
  };
  return notifyAdded(push, config, invite, adder, userIds);
}

export function notifyAddedToGroup(push: Push, config: Config, group: ConversationDTO, adder: UserRow, userIds: number[]) {
  const invite = {
    kind: 'group' as const,
    title: group.title ?? 'Group',
    body: `${adder.display_name} added you to this group.`,
    tag: `group-${group.id}`,
    conversationId: group.id,
  };
  return notifyAdded(push, config, invite, adder, userIds);
}
