import { useEffect, useId, useRef, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { CloseIcon } from '../components/icons';
import styles from './Dialog.module.css';

type Props = {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  headerStart?: ReactNode;
  headerEnd?: ReactNode;
  busy?: boolean;
  flush?: boolean;
  phoneFullscreen?: boolean;
  width?: number;
  maxHeight?: string;
  className?: string;
};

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
  const { title, onClose, children, footer, headerStart, headerEnd, busy, flush, phoneFullscreen, className } = props;
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const typed = useRef(false);
  const downOnBackdrop = useRef(false);
  const close = () => {
    if (!busy) onClose();
  };

  useModal(ref);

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
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
      onInput={() => (typed.current = true)}
      onMouseDown={(event) => (downOnBackdrop.current = event.target === event.currentTarget)}
      onClick={(event) => {
        if (downOnBackdrop.current && event.target === event.currentTarget && !typed.current) close();
      }}
    >
      <div className={styles.panel}>
        <header className={styles.head}>
          {headerStart}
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
