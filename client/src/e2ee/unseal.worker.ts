import { decryptContent } from '../../../shared/e2ee';
import type { Sealed } from './unseal';

addEventListener('message', (event: MessageEvent<Sealed[]>) => {
  void Promise.all(event.data.map((sealed) => decryptContent(...sealed).catch(() => null))).then((opened) => postMessage(opened));
});
