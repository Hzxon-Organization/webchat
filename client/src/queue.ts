export function keyedQueue() {
  const tails = new Map<unknown, Promise<unknown>>();
  return <T>(key: unknown, job: () => Promise<T>): Promise<T> => {
    const run = (tails.get(key) ?? Promise.resolve()).then(job);
    tails.set(key, run.catch(() => undefined));
    return run;
  };
}
