import type { ReactNode } from 'react';
import styles from './Collapsible.module.css';

type Props = { trigger: ReactNode; defaultIsOpen?: boolean; children: ReactNode };

/** A fold the reader opens; `<details>` gives it the keyboard and the open state for free. */
export function Collapsible({ trigger, defaultIsOpen = false, children }: Props) {
  return (
    <details className={styles.fold} open={defaultIsOpen}>
      <summary className={styles.summary}>{trigger}</summary>
      <div className={styles.body}>{children}</div>
    </details>
  );
}
