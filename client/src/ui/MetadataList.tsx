import type { ReactNode } from 'react';
import styles from './MetadataList.module.css';

/** Facts as label and value pairs. */
export const MetadataList = ({ children }: { children: ReactNode }) => <dl className={styles.list}>{children}</dl>;

// A div may group a dt with its dd inside a dl, and keeps each pair on one grid row.
export const MetadataListItem = ({ label, children }: { label: ReactNode; children: ReactNode }) => (
  <div className={styles.item}>
    <dt className={styles.label}>{label}</dt>
    <dd className={styles.value}>{children}</dd>
  </div>
);
