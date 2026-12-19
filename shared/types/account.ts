import { type ConversationDTO, type MessageDTO, type ProjectDTO } from './chat.js';
import { type DocDTO } from './docs.js';


export interface PublicKeysDTO {
  dh: string;
  sign: string;
}

export interface UserDTO {
  id: number;
  username: string;
  displayName: string;
  online: boolean;
  lastSeen: number | null;
  keys: PublicKeysDTO | null;
  agentOwner: number | null;
  protocol: number;
  agentRepos: AgentRepoDTO[];
  deleted: boolean;
}

export interface AgentRepoDTO {
  repo: string;
  online: boolean;
  lastSeen: number;
  protocol: number;
}

export interface BootstrapDTO {
  me: UserDTO;
  users: UserDTO[];
  projects: ProjectDTO[];
  conversations: ConversationDTO[];
  cursor: number;
  stamp: string;
  urgent: MessageDTO[];
  docs: DocDTO[];
}

export interface ConfigDTO {
  vapidPublicKey: string;
  kdfSalt: string;
  release: string;
  files: boolean;
}

export interface SealedBackupDTO {
  iv: string;
  data: string;
}

export interface AccountKeysInput {
  dh: string;
  sign: string;
  backup: SealedBackupDTO;
}

export interface RegisterInput {
  username: string;
  displayName: string;
  authKey: string;
  inviteCode: string;
  keys: AccountKeysInput;
}

export interface LoginResponse {
  user: UserDTO;
  backup: SealedBackupDTO | null;
}
