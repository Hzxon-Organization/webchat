import { fromBase64Url, toBase64Url, type Identity } from '../shared/e2ee.ts';

export async function oldKeyCopy(raw: Uint8Array<ArrayBuffer>, from: { id: number; identity: Identity }, to: { id: number; dh: string }, keyId: string) {
  const shared = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: await crypto.subtle.importKey('raw', fromBase64Url(to.dh), { name: 'ECDH', namedCurve: 'P-256' }, false, []) },
    from.identity.dhPrivate,
    256,
  );
  const pair = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: fromBase64Url(keyId), info: new TextEncoder().encode(`webchat/chat-key/v1|from:${from.id}|to:${to.id}`) },
    await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']),
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(keyId) }, pair, raw);
  return { iv: toBase64Url(iv), data: toBase64Url(data) };
}
