import type { TestContext } from 'node:test';

export function holdNextSeal(t: TestContext) {
  const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
  let on!: () => void;
  const held = new Promise<void>((resolve) => (on = resolve));
  const reached = new Promise<void>((resolve) => {
    t.mock.method(crypto.subtle, 'encrypt', (...args: Parameters<typeof encrypt>) => (resolve(), held.then(() => encrypt(...args))), { times: 1 });
  });
  return { reached, on };
}
