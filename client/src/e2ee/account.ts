import { deriveAccountSecrets, openIdentity, sealIdentity, type AccountSecrets } from '../../../shared/e2ee';
import type { LoginResponse, UserDTO } from '../../../shared/types';
import { announceAccountChange, api, ApiError } from '../api';
import { keyring } from './keyring';

async function secretsFor(username: string, password: string): Promise<AccountSecrets> {
  const { kdfSalt } = await api.config();
  return deriveAccountSecrets(password, username, kdfSalt);
}

async function finishKeys(response: LoginResponse, secrets: AccountSecrets) {
  if (response.backup) {
    const identity = await openIdentity(response.backup, secrets.backupKey);
    const listed = response.user.keys;
    if (!listed || listed.dh !== identity.publicKeys.dh || listed.sign !== identity.publicKeys.sign) {
      throw new Error('The server lists different encryption keys for your account than your backup holds. Do not use this site until the owner checks it.');
    }
    await keyring.adopt(response.user.id, identity);
    return;
  }
  const created = await keyring.createSecrets();
  const backup = await sealIdentity(created, secrets.backupKey);
  await api.putKeys(secrets.authKey, { ...created.publicKeys, backup });
  await keyring.adopt(response.user.id, created);
}

async function upgrade(username: string, password: string, secrets: AccountSecrets) {
  const response = await api.upgrade(username, password, secrets.authKey);
  await finishKeys(response, secrets);
}

export async function register(input: { username: string; displayName: string; password: string; inviteCode: string }) {
  const secrets = await secretsFor(input.username, input.password);
  const created = await keyring.createSecrets();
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
  try {
    await finishKeys(await api.login(username, secrets.authKey), secrets);
  } catch (error) {
    if (!(error instanceof ApiError && error.code === 'upgrade_required')) throw error;
    await upgrade(username, password, secrets);
  }
  announceAccountChange();
}

export async function unlock(me: UserDTO, password: string) {
  const secrets = await secretsFor(me.username, password);
  try {
    await finishKeys(await api.keysBackup(secrets.authKey), secrets);
  } catch (error) {
    if (error instanceof ApiError && error.code === 'upgrade_required') return upgrade(me.username, password, secrets);
    throw error;
  }
}
