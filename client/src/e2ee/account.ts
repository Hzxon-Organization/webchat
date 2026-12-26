import { deriveAccountSecrets, openIdentity, sealIdentity, type AccountSecrets } from '../../../shared/e2ee';
import type { LoginResponse, UserDTO } from '../../../shared/types';
import { announceAccountChange, api } from '../api';
import { finishSignOut } from '../chat/core';
import { keyring } from './keyring';

async function secretsFor(username: string, password: string): Promise<AccountSecrets> {
  const { kdfSalt } = await api.config();
  return deriveAccountSecrets(password, username, kdfSalt);
}

async function finishKeys(response: LoginResponse, secrets: AccountSecrets) {
  if (!response.backup) throw new Error('The server has no encryption keys for your account. Ask the owner of this site for help.');
  const identity = await openIdentity(response.backup, secrets.backupKey);
  const listed = response.user.keys;
  if (!listed || listed.dh !== identity.publicKeys.dh || listed.sign !== identity.publicKeys.sign) {
    throw new Error('The server lists different encryption keys for your account than your backup holds. Do not use this site until the owner checks it.');
  }
  await keyring.adopt(response.user.id, identity);
}

export async function register(input: { username: string; displayName: string; password: string; inviteCode: string }) {
  const secrets = await secretsFor(input.username, input.password);
  const created = await keyring.createSecrets();
  await finishSignOut();
  const user = await api.register({
    username: input.username,
    displayName: input.displayName,
    authKey: secrets.authKey,
    inviteCode: input.inviteCode,
    keys: { ...created.publicKeys, backup: await sealIdentity(created, secrets.backupKey) },
  });
  await keyring.adopt(user.id, created);
  announceAccountChange();
}

export async function signIn(username: string, password: string) {
  const secrets = await secretsFor(username, password);
  await finishSignOut();
  await finishKeys(await api.login(username, secrets.authKey), secrets);
  announceAccountChange();
}

export async function unlock(me: UserDTO, password: string) {
  const secrets = await secretsFor(me.username, password);
  await finishKeys(await api.keysBackup(secrets.authKey), secrets);
}
