import { type EnvelopeDTO } from './chat.js';

export interface BarkDeviceDTO {
  key: string;
  registeredAt: number;
  seenAt: number;
}

export interface BarkDTO {
  configured: boolean;
  link: {
    serverUrl: string;
    cipherKey: string | null;
    devices: BarkDeviceDTO[];
  } | null;
}

export interface PushPayload {
  kind: 'message' | 'reaction' | 'sync' | 'project' | 'group' | 'github' | 'test';
  title: string;
  body: string;
  bodyPrefix: string;
  urgent: boolean;
  tag: string;
  conversationId: number | null;
  messageId: number | null;
  senderId: number | null;
  clientId: string | null;
  envelope: EnvelopeDTO | null;
  unreadTotal: number | null;
  sentAt: number;
  url: string | null;
}

export type WorkerToPageMessage =
  | { type: 'push'; payload: PushPayload }
  | { type: 'open-conversation'; conversationId: number }
  | { type: 'subscription-changed' };

/**
 * True for Apple's push service, which Safari and web apps on iPhone and iPad use. WebKit revokes a
 * subscription after a few pushes that show no notification, so such an endpoint never gets a push
 * that only wakes an open tab (D-047).
 */
export function showsEveryPush(endpoint: string | null): boolean {
  if (!endpoint) return false;
  try {
    const host = new URL(endpoint).hostname;
    return host === 'push.apple.com' || host.endsWith('.push.apple.com');
  } catch {
    return false;
  }
}
