import { type UserDTO } from './account.js';
import { type DocDTO } from './docs.js';
import { type BotNoteDTO } from './bots.js';
import { type PermitDTO, type PromptDTO } from './runs.js';
import { LIMITS } from './limits.js';

export interface EnvelopeDTO {
  v: 1;
  kid: string;
  iv: string;
  ct: string;
  sig: string;
}

export type MessageKind = 'message' | 'reaction' | 'github' | 'sync' | 'events';

export interface MessageDTO {
  id: number;
  conversationId: number;
  senderId: number | null;
  kind: MessageKind;
  body: string;
  envelope: EnvelopeDTO | null;
  urgent: boolean;
  createdAt: number;
  clientId: string | null;
}

export interface MemberState {
  userId: number;
  lastDeliveredId: number;
  lastReadId: number;
}

export type ConversationType = 'direct' | 'group' | 'channel';

export interface WrappedKeyDTO {
  wrappedBy: number;
  iv: string;
  data: string;
}

export interface KeyLinkDTO {
  keyId: string;
  previousKeyId: string;
  iv: string;
  data: string;
}

export interface ConversationDTO {
  id: number;
  type: ConversationType;
  title: string | null;
  projectId: number | null;
  ownerId: number | null;
  members: MemberState[];
  lastMessage: MessageDTO | null;
  unread: number;
  updatedAt: number;
  keyId: string | null;
  myKey: WrappedKeyDTO | null;
  keyLinks: KeyLinkDTO[];
  needsNewKey: boolean;
  muted: boolean;
}

export interface ProjectDTO {
  id: number;
  name: string;
  ownerId: number;
  createdAt: number;
  memberIds: number[];
}

export interface WrappedKeyInput {
  userId: number;
  iv: string;
  data: string;
}

export interface ChatKeyInput {
  keyId: string;
  wrappedKeys: WrappedKeyInput[];
}

export interface FirstChatKeyInput extends ChatKeyInput {
  conversationId: number;
}

export interface SyncRequest {
  cursor: number;
  stamp: string;
  attentive: boolean;
  tabId: string;
  endpoint: string | null;
  editing?: { docId: string; section: string } | null;
  repo?: string | null;
  repos?: string[];
  protocol?: number;
}

export type SyncResponse =
  | { changed: false; stamp: string; cursor: number }
  | {
      changed: true;
      stamp: string;
      cursor: number;
      users: UserDTO[];
      projects: ProjectDTO[];
      conversations: ConversationDTO[];
      messages: MessageDTO[];
      more: boolean;
      docs: DocDTO[];
    };

export interface SendMessageInput {
  envelope: EnvelopeDTO;
  urgent: boolean;
  clientId: string;
  kind?: Exclude<MessageKind, 'github'>;
  fileId?: string;
  fileIds?: string[];
}

export interface CreateProjectInput {
  name: string;
  memberIds: number[];
  key: FirstChatKeyInput;
}

export interface CreateProjectResponse {
  project: ProjectDTO;
  channel: ConversationDTO;
}

export interface CreateChannelInput {
  name: string;
  key: FirstChatKeyInput;
}

export interface SharedChannelKeyInput {
  conversationId: number;
  keyId: string;
  wrappedKeys: WrappedKeyInput[];
}

export interface AddProjectMembersInput {
  userIds: number[];
  channelKeys: SharedChannelKeyInput[];
}

export interface KeyLinkInput {
  previousKeyId: string;
  iv: string;
  data: string;
}

export interface RotatedKeyInput extends ChatKeyInput {
  link: KeyLinkInput;
}

export interface RotatedChannelKeyInput extends RotatedKeyInput {
  conversationId: number;
}

export interface RemoveProjectMemberInput {
  channelKeys: RotatedChannelKeyInput[];
}

export interface AddGroupMembersInput {
  userIds: number[];
  key: ChatKeyInput | null;
}

export interface RemoveGroupMemberInput {
  key: RotatedKeyInput | null;
}

export interface NewOwnerInput {
  userId: number;
}

export const withoutMarks = (text: string) => text.replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '').replace(/```\w*|\*\*|__|`/g, '');

export function previewOf(content: { text: string; pull?: { title: string } | null; prompt?: PromptDTO | null; permit?: PermitDTO | null; bot?: BotNoteDTO | null }) {
  if (content.permit?.kind === 'question') return content.permit.questions ? 'Your agent asks you a question' : 'Your agent asks your permission';
  if (content.bot?.kind === 'ask') return `${content.bot.name} asks to ${content.bot.other ? `talk to ${content.bot.other.name}` : 'post in a channel'}: ${content.text}`;
  if (content.bot && 'name' in content.bot) return `${content.bot.name}: ${withoutMarks(content.text)}`;
  if (content.pull) return `Pull request: ${content.pull.title}`;
  if (content.prompt?.kind === 'answer') return withoutMarks(content.text);
  return content.text;
}

export const CHANNEL_NAME = /^[\p{Ll}\p{Lo}\p{Lm}\p{M}\p{N}]+(-[\p{Ll}\p{Lo}\p{Lm}\p{M}\p{N}]+)*$/u;

export const isChannelName = (name: string) => name.length <= LIMITS.channelNameLength && CHANNEL_NAME.test(name);

export const toChannelName = (value: string) =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{Ll}\p{Lo}\p{Lm}\p{M}\p{N}]+/gu, '-')
    .slice(0, LIMITS.channelNameLength)
    .replace(/^[^\p{Ll}\p{Lo}\p{Lm}\p{M}\p{N}]+|[^\p{Ll}\p{Lo}\p{Lm}\p{M}\p{N}]+$/gu, '');
