import { type EnvelopeDTO } from './chat.js';

export interface DocRevisionDTO {
  id: number;
  docId: string;
  section: string;
  authorId: number;
  envelope: EnvelopeDTO;
  createdAt: number;
  updatedAt: number;
}

export interface DocDTO {
  id: string;
  conversationId: number;
  createdBy: number;
  createdAt: number;
  version: number;
  updatedBy: number;
  updatedAt: number;
  title: DocRevisionDTO | null;
  locks: Array<{ section: string; userId: number }>;
}

export interface CreateDocInput {
  id: string;
  conversationId: number;
  revisions: Array<{ section: string; envelope: EnvelopeDTO }>;
}

export interface CardNoteDTO {
  kind: 'ready' | 'review' | 'assign';
  card: string;
  docId: string;
  section: string;
}
