import type { UserDTO } from '../../../shared/types';
import { keyring } from '../e2ee/keyring';
import { store } from '../store';
import { checkKeys, retryUnreadable } from './core';

const checkedCodes = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('webchat-checked-codes');
checkedCodes?.addEventListener('message', () => {
  if (store.get().me) afterCheck().catch(() => undefined);
});

async function afterCheck() {
  await checkKeys();
  await retryUnreadable(Object.values(store.get().conversations));
}

export async function trustKeys(user: UserDTO) {
  await keyring.trust(user);
  checkedCodes?.postMessage(null);
  await afterCheck();
}

export async function verifyKeys(user: UserDTO) {
  await keyring.verify(user);
  await trustKeys(user);
}
