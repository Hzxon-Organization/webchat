const SLOP = 6;
const HOLD_MS = 300;
const EDGE = 48;
const SPEED = 14;
const UNDER = 28;

type Down = { pointerId: number; pointerType: string; button: number; clientX: number; clientY: number; target: EventTarget | null };

let lifted = false;

// A browser scrolls the page under a finger unless a touchmove that was listened to before the touch prevents it.
export const holdPage = (event: { preventDefault: () => void }) => lifted && event.preventDefault();

const past = (at: number, from: number, to: number) => (at < from + EDGE ? -SPEED : at > to - EDGE ? SPEED : 0);

export function dragCard(down: Down, card: HTMLElement, drop: (lane: string) => void) {
  if (lifted || down.button !== 0 || (down.target as Element).closest('a, .board-card-action')) return;
  const mouse = down.pointerType === 'mouse';
  const from = card.closest<HTMLElement>('[data-lane]')?.dataset.lane;
  const box = card.closest<HTMLElement>('.board-lanes, .board-list');
  const page = document.documentElement;
  const drag = new AbortController();
  const { signal } = drag;
  let at = { x: down.clientX, y: down.clientY };
  let ghost: HTMLElement | null = null;
  let target: HTMLElement | null = null;
  let grip = { x: 0, y: 0 };

  const aim = (lane: HTMLElement | null) => {
    if (lane === target) return;
    target?.classList.remove('is-target');
    lane?.classList.add('is-target');
    target = lane;
  };
  const follow = () => {
    ghost!.style.translate = `${at.x - down.clientX + grip.x}px ${at.y - down.clientY + grip.y}px`;
    const lane = document.elementFromPoint(at.x, at.y)?.closest<HTMLElement>('[data-lane]') ?? null;
    aim(lane?.dataset.lane === from ? null : lane);
  };
  const scroll = () => {
    if (signal.aborted) return;
    if (box) {
      const { left, right, top, bottom } = box.getBoundingClientRect();
      if (at.y > top && at.y < bottom) box.scrollBy(past(at.x, left, right), past(at.y, top, bottom));
      follow();
    }
    requestAnimationFrame(scroll);
  };
  const lift = () => {
    if (lifted) return end();
    const { left, top, width } = card.getBoundingClientRect();
    lifted = true;
    ghost = card.cloneNode(true) as HTMLElement;
    ghost.inert = true;
    ghost.classList.add('is-ghost');
    if (!mouse) {
      ghost.classList.add('is-under-finger');
      grip = { x: down.clientX - left - width / 2, y: down.clientY - top + UNDER };
    }
    Object.assign(ghost.style, { left: `${left}px`, top: `${top}px`, width: `${width}px` });
    document.body.append(ghost);
    card.classList.add('is-lifted');
    page.classList.add('is-dragging-card');
    follow();
    scroll();
  };
  const hold = mouse ? undefined : setTimeout(lift, HOLD_MS);
  const end = () => {
    clearTimeout(hold);
    drag.abort();
    aim(null);
    if (!ghost) return;
    lifted = false;
    ghost.remove();
    card.classList.remove('is-lifted');
    page.classList.remove('is-dragging-card');
  };

  const on = (type: string, heard: (e: PointerEvent) => void) =>
    window.addEventListener(type, (e) => (e as PointerEvent).pointerId === down.pointerId && heard(e as PointerEvent), { signal });
  on('pointermove', (e) => {
    at = { x: e.clientX, y: e.clientY };
    if (ghost) return follow();
    if (Math.hypot(at.x - down.clientX, at.y - down.clientY) < SLOP) return;
    if (mouse) lift();
    else end();
  });
  on('pointerup', () => {
    const lane = target?.dataset.lane;
    if (ghost) {
      // The browser sends a click after the pointer goes up, also when it moved.
      const quiet = (e: Event) => (e.preventDefault(), e.stopPropagation());
      window.addEventListener('click', quiet, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', quiet, true));
    }
    end();
    if (lane !== undefined) drop(lane);
  });
  on('pointercancel', end);
  window.addEventListener('contextmenu', (e) => ghost && e.preventDefault(), { signal });
  window.addEventListener(
    'keydown',
    (e) => {
      if (!ghost || e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      end();
    },
    { signal, capture: true },
  );
}
