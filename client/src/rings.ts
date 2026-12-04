// The server's ring stream (D-201). While the tab is visible, GET /api/events stays open and
// `ring` means something this account sees changed. It carries no content: the page checks in with
// POST /api/sync, which stays the one road for content. The timers in chat/core.ts keep running, so
// a stream that is down costs only delay.

/** Calls `onRing` at each ring, and at each connection, since a ring sent while it was down was missed. Returns the stop function. */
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
