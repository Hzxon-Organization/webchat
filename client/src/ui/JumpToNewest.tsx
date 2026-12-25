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
    const onScroll = () => {
      const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      stick.current = near;
      setAway(!near);
    };
    const onDrawn = () => {
      if (stick.current) el.scrollTop = el.scrollHeight;
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    addEventListener('drawn', onDrawn);
    return () => {
      el.removeEventListener('scroll', onScroll);
      removeEventListener('drawn', onDrawn);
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
