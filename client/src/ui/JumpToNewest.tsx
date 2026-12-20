import { useEffect, useRef, useState, type RefObject } from 'react';
import { reducedMotion } from '../appearance';
import { ArrowDownIcon } from '../components/icons';
import { IconButton } from './IconButton';
import styles from './JumpToNewest.module.css';

/** Tracks whether a scroller sits within 80 px of its bottom, where new content should be followed. */
export function useFollow(scroller: RefObject<HTMLElement | null>, resetKey: unknown) {
  const stick = useRef(true);
  const [away, setAway] = useState(false);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onScroll = () => {
      const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      stick.current = near;
      setAway(!near);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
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

/** A round button at the scroller's bottom center. `above` puts it over a sticky footer inside the scroller. */
export function JumpToNewest({ shown, onJump, above }: { shown: boolean; onJump: () => void; above?: boolean }) {
  if (!shown) return null;
  return (
    <div className={above ? styles.above : styles.anchor}>
      <IconButton className={styles.button} label="Jump to newest" icon={<ArrowDownIcon />} onClick={onJump} />
    </div>
  );
}
