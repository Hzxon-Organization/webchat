import { useEffect, useRef, useState, type RefObject } from 'react';
import { reducedMotion } from '../appearance';
import { ArrowDownIcon } from '../components/icons';
import { IconButton } from './IconButton';
import styles from './JumpToNewest.module.css';

export function useFollow(scroller: RefObject<HTMLElement | null>, resetKey: unknown) {
  const stick = useRef(true);
  const [away, setAway] = useState(false);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let top = 0;
    let opening = 0;
    const settle = (still = false) => {
      stick.current = still || el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      setAway(!stick.current);
    };
    // A browser tells of a scroll a frame later, when more may have loaded below the end it went to.
    const onScroll = () => {
      settle(stick.current && el.scrollTop >= top);
      top = el.scrollTop;
    };
    const onClick = () => {
      if (!stick.current) return;
      opening++;
      // A browser sends `toggle` after the click, so what an opened `details` draws then can miss the next frame.
      requestAnimationFrame(() =>
        setTimeout(() => {
          opening--;
          if (!opening) settle();
        }, 100),
      );
    };
    const sizes = new ResizeObserver(() => {
      if (stick.current && !opening) el.scrollTop = el.scrollHeight;
    });
    const watch = (nodes: NodeList) => nodes.forEach((row) => row instanceof Element && sizes.observe(row));
    const rows = new MutationObserver((changes) => {
      for (const { addedNodes, removedNodes } of changes) {
        removedNodes.forEach((row) => row instanceof Element && sizes.unobserve(row));
        watch(addedNodes);
      }
    });
    sizes.observe(el);
    watch(el.childNodes);
    rows.observe(el, { childList: true });
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('click', onClick, true);
    return () => {
      sizes.disconnect();
      rows.disconnect();
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('click', onClick, true);
    };
  }, [scroller]);

  useEffect(() => {
    stick.current = true;
    setAway(false);
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [scroller, resetKey]);

  const jump = () => {
    stick.current = true;
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: reducedMotion() ? 'auto' : 'smooth' });
  };

  return { stick, away, jump };
}

export function JumpToNewest({ shown, onJump, above }: { shown: boolean; onJump: () => void; above?: boolean }) {
  if (!shown) return null;
  return (
    <div className={above ? styles.above : styles.anchor}>
      <IconButton className={styles.button} label="Jump to newest" icon={<ArrowDownIcon />} onClick={onJump} />
    </div>
  );
}
