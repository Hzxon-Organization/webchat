import type { ReactNode } from 'react';
import styles from './Collapsible.module.css';

type Props = { trigger: ReactNode; defaultIsOpen?: boolean; children: ReactNode };

export function Collapsible({ trigger, defaultIsOpen = false, children }: Props) {
  return (
    <details className={styles.fold} open={defaultIsOpen}>
      <summary className={styles.summary}>{trigger}</summary>
      <div className={styles.body}>{children}</div>
    </details>
  );
}
