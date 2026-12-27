import type { ReactNode } from 'react';
import styles from './Collapsible.module.css';

type Props = { trigger: ReactNode; defaultIsOpen?: boolean; onOpen?: () => void; onClose?: () => void; children: ReactNode };

export function Collapsible({ trigger, defaultIsOpen = false, onOpen, onClose, children }: Props) {
  return (
    <details className={styles.fold} open={defaultIsOpen} onToggle={(e) => (e.currentTarget.open ? onOpen : onClose)?.()}>
      <summary className={styles.summary}>{trigger}</summary>
      <div className={styles.body}>{children}</div>
    </details>
  );
}
