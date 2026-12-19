export function followRings(onRing: () => void): () => void {
  if (typeof EventSource === 'undefined') return () => undefined;
  let source: EventSource | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;

  const open = () => {
    source = new EventSource('/api/events');
    source.addEventListener('open', () => {
      failures = 0;
      onRing();
    });
    source.addEventListener('ring', onRing);
    // The browser reconnects a dropped stream by itself. An answer it refuses, such as an old
    // server's 404, closes the stream for good, so try again later with a growing delay.
    source.addEventListener('error', () => {
      if (source?.readyState === EventSource.CLOSED) retry = setTimeout(open, Math.min(60_000, 1000 * 2 ** failures++));
    });
  };
  const close = () => {
    clearTimeout(retry);
    source?.close();
    source = undefined;
  };
  const follow = () => (document.visibilityState === 'visible' ? source ?? open() : close());

  follow();
  document.addEventListener('visibilitychange', follow);
  return () => {
    document.removeEventListener('visibilitychange', follow);
    close();
  };
}
