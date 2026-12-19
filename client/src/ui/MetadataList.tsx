import type { ReactNode } from 'react';
import styles from './MetadataList.module.css';

export const MetadataList = ({ children }: { children: ReactNode }) => <dl className={styles.list}>{children}</dl>;

export const MetadataListItem = ({ label, children }: { label: ReactNode; children: ReactNode }) => (
  <div className={styles.item}>
    <dt className={styles.label}>{label}</dt>
    <dd className={styles.value}>{children}</dd>
  </div>
);
