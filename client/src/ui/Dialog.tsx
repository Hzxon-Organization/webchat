import { useEffect, useId, useRef, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { CloseIcon } from '../components/icons';
import styles from './Dialog.module.css';

type Props = {
  title: ReactNode;
  onClose: () => void;
  guardsTypedText?: boolean;
  children: ReactNode;
  footer?: ReactNode;
  headerEnd?: ReactNode;
  busy?: boolean;
  flush?: boolean;
  phoneFullscreen?: boolean;
  width?: number;
  maxHeight?: string;
  className?: string;
};

const open: Array<{ guardsTypedText: () => boolean | undefined; typed: () => boolean; close: () => void }> = [];

export const holdsTyped = () => open.some((dialog) => dialog.guardsTypedText() && dialog.typed());

export function askAboutTypedText() {
  if (!holdsTyped()) return false;
  const top = open.at(-1)!;
  if (top.guardsTypedText() || !top.typed()) top.close();
  return true;
}

export function useModal(ref: RefObject<HTMLDialogElement | null>) {
  useEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement as HTMLElement | null;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => {
      dialog.close();
      opener?.focus();
    };
  }, [ref]);
}

export function Dialog(props: Props) {
  const { title, onClose, children, footer, headerEnd, busy, flush, phoneFullscreen, className } = props;
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const typed = useRef(false);
  const downOnBackdrop = useRef(false);
  const close = () => {
    if (!busy) onClose();
  };

  useModal(ref);
  const latest = useRef({ guardsTypedText: props.guardsTypedText, close });
  latest.current = { guardsTypedText: props.guardsTypedText, close };
  useEffect(() => {
    const entry = { guardsTypedText: () => latest.current.guardsTypedText, typed: () => typed.current, close: () => latest.current.close() };
    open.push(entry);
    return () => void open.splice(open.indexOf(entry), 1);
  }, []);

  const style = { '--width': `${props.width ?? 440}px`, '--max-height': props.maxHeight ?? 'min(680px, 85dvh)' } as CSSProperties;
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={`${styles.dialog} ${phoneFullscreen ? styles.phoneFullscreen : ''} ${className ?? ''}`}
      style={style}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      // Chrome skips a second cancel without a click in between and closes anyway, and Escape is not
      // a click, so Escape is caught here before it becomes a cancel.
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
      // Chrome closes it on a second Escape or Back even when its cancel event is prevented.
      onClose={() => {
        const box = ref.current;
        if (box?.isConnected && !box.open) box.showModal();
      }}
      onInput={() => (typed.current = true)}
      onMouseDown={(event) => (downOnBackdrop.current = event.target === event.currentTarget)}
      onClick={(event) => {
        if (downOnBackdrop.current && event.target === event.currentTarget && !typed.current) close();
      }}
    >
      <div className={styles.panel}>
        <header className={styles.head}>
          <h2 id={titleId} className={styles.title}>
            {title}
          </h2>
          {headerEnd}
          <button type="button" className="btn btn-icon sm" aria-label="Close" disabled={busy} onClick={close}>
            <CloseIcon width={18} height={18} />
          </button>
        </header>
        <div className={flush ? styles.flush : styles.body}>{children}</div>
        {footer && <footer className={styles.foot}>{footer}</footer>}
      </div>
    </dialog>
  );
}
