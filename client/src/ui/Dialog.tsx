import { useEffect, useId, useRef, type CSSProperties, type ReactNode } from 'react';
import { CloseIcon } from '../components/icons';
import styles from './Dialog.module.css';

type Props = {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  /** Actions under a line, aligned to the end. */
  footer?: ReactNode;
  /** Shown before the title and before the close button, such as a back or a more button. */
  headerStart?: ReactNode;
  headerEnd?: ReactNode;
  /** While true, Escape, the backdrop and the close button leave the dialog open. */
  busy?: boolean;
  /** Drops the body's padding and gap, for content that lays itself out edge to edge. */
  flush?: boolean;
  /** On a phone, fills the whole screen instead of rising from the bottom. */
  phoneFullscreen?: boolean;
  width?: number;
  maxHeight?: string;
  className?: string;
};

/** A modal on the native `<dialog>`, which keeps focus inside and stacks over other dialogs. Mount
 * it to open it. A backdrop click closes it only until someone types, so no typing is lost. React's
 * `autoFocus` runs before the dialog opens and so does nothing here: mark the field `data-autofocus`. */
export function Dialog(props: Props) {
  const { title, onClose, children, footer, headerStart, headerEnd, busy, flush, phoneFullscreen, className } = props;
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const typed = useRef(false);
  const downOnBackdrop = useRef(false);
  const close = () => {
    if (!busy) onClose();
  };

  useEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement as HTMLElement | null;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => {
      dialog.close();
      opener?.focus();
    };
  }, []);

  const style = { '--width': `${props.width ?? 440}px`, '--max-height': props.maxHeight ?? 'min(680px, 85dvh)' } as CSSProperties;
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={`${styles.dialog} ${phoneFullscreen ? styles.phoneFullscreen : ''} ${className ?? ''}`}
      style={style}
      onCancel={(event) => {
        // The page decides when the dialog goes: it unmounts it.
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
      // The dialog element is the backdrop: the panel covers the rest of it. A drag that starts in
      // the panel, such as selecting text, and ends outside does not close it.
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
