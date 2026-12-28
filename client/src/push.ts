import { api, ApiError } from './api';
import { iosVersion } from './ios';
import { fromBase64Url } from '../../shared/e2ee';
import type { MessageDTO } from '../../shared/types';

declare global {
  interface Window {
    webchatDesktop?: {
      pair(text: string): Promise<{ ok: boolean; text: string }>;
      deliver?(message: MessageDTO): Promise<void>;
      onAgent?(listener: (method: string, params: unknown) => void): void;
      pickFolder?(): Promise<{ ok: boolean; text: string; folder?: string }>;
      onShown?(listener: (shown: boolean) => void): void;
      titleBar?: boolean;
      shown?: boolean;
      kept?: string;
      onLeave?(listener: () => void): void;
      mayGo?(): void;
      keep?(state: string): void;
      getKeepAwake?(): Promise<boolean>;
      setKeepAwake?(on: boolean): Promise<boolean>;
    };
  }
}

export type PermissionState = NotificationPermission | 'unsupported';

export interface PushState {
  permission: PermissionState;
  pushSupported: boolean;
  subscribed: boolean;
  endpoint: string | null;
  needsInstall: boolean;
  oldIos: boolean;
}

const isIos =
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);
const isStandalone =
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;
export const oldIos = (iosVersion(navigator.userAgent) ?? Infinity) < 16.4;
/** Electron has no Web Push service. */
export const desktopApp = window.webchatDesktop !== undefined;

const OFF_KEY = 'webchat.pushOff';

let registration: Promise<ServiceWorkerRegistration | null> | undefined;

export function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return Promise.resolve(null);
  registration ??= navigator.serviceWorker
    .register('/sw.js', import.meta.env.DEV ? { type: 'module' } : undefined)
    .then(() => navigator.serviceWorker.ready)
    .catch((error: unknown) => {
      console.warn('Service worker registration failed', error);
      return null;
    });
  return registration;
}

export async function getPushState(): Promise<PushState> {
  const permission: PermissionState = 'Notification' in window ? Notification.permission : 'unsupported';
  const pushSupported = !desktopApp && 'PushManager' in window && 'serviceWorker' in navigator;
  const reg = pushSupported ? await registerServiceWorker() : null;
  const subscription = reg ? await reg.pushManager.getSubscription().catch(() => null) : null;
  return {
    permission,
    pushSupported: pushSupported && reg !== null,
    subscribed: subscription !== null && permission === 'granted',
    endpoint: permission === 'granted' ? (subscription?.endpoint ?? null) : null,
    needsInstall: isIos && !isStandalone && !oldIos,
    oldIos,
  };
}

/** Must run from a click: browsers only show the permission prompt in response to user action. */
export async function enableNotifications(): Promise<PushState> {
  if (!('Notification' in window)) return getPushState();
  const permission = await Notification.requestPermission();
  if (permission === 'granted') {
    localStorage.removeItem(OFF_KEY);
    await subscribeThisDevice();
  }
  return getPushState();
}

async function subscribeThisDevice() {
  const reg = await registerServiceWorker();
  if (!reg || desktopApp || !('PushManager' in window)) return;
  const subscribe = async () => {
    const { vapidPublicKey } = await api.config();
    return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromBase64Url(vapidPublicKey) });
  };
  const subscription = (await reg.pushManager.getSubscription()) ?? (await subscribe());
  try {
    await api.subscribePush(subscription.toJSON());
  } catch (error) {
    if (!(error instanceof ApiError && error.code === 'endpoint_taken')) throw error;
    await subscription.unsubscribe();
    await api.subscribePush((await subscribe()).toJSON());
  }
}

export async function syncPushSubscription(): Promise<void> {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  if (localStorage.getItem(OFF_KEY)) return;
  try {
    await subscribeThisDevice();
  } catch (error) {
    console.warn('Could not sync the push subscription', error);
  }
}

/** Safari has no `pushManager` in an iPhone's tab, and `ready` waits until a first worker is installed. */
export async function subscriptionHere() {
  const reg = await navigator.serviceWorker?.getRegistration();
  return reg?.pushManager?.getSubscription();
}

export async function disablePushHere(): Promise<PushState> {
  const subscription = await subscriptionHere();
  if (subscription) {
    await api.unsubscribePush(subscription.endpoint).catch(() => undefined);
    await subscription.unsubscribe();
  }
  return getPushState();
}

export async function turnOffPushHere(): Promise<PushState> {
  localStorage.setItem(OFF_KEY, 'yes');
  return disablePushHere();
}

export type NotificationTarget = { conversationId: number } | { url: string };

export async function showLocalNotification(title: string, body: string, tag: string, urgent: boolean, target: NotificationTarget) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const reg = await registerServiceWorker();
  const options: NotificationOptions & { renotify?: boolean } = {
    body,
    tag,
    renotify: true,
    requireInteraction: urgent,
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-72.png',
    data: target,
  };
  if (reg) await reg.showNotification(title, options);
  else new Notification(title, options);
}
