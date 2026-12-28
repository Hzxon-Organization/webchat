export function dragSideways(start: { preventDefault: () => void; clientX: number; pointerId: number }, move: (by: number) => void) {
  start.preventDefault();
  const drag = new AbortController();
  const on = (type: 'pointermove' | 'pointerup' | 'pointercancel', heard: (e: PointerEvent) => void) =>
    window.addEventListener(type, (e) => e.pointerId === start.pointerId && heard(e), { signal: drag.signal });
  on('pointermove', (e) => move(e.clientX - start.clientX));
  on('pointerup', () => drag.abort());
  on('pointercancel', () => drag.abort());
}
