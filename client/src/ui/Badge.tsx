import styles from './Badge.module.css';

type Props = { label: string | number; variant?: 'neutral' | 'info' | 'success' | 'warning' | 'error' };

/** A count, or a word or two of state, tinted by its tone. */
export const Badge = ({ label, variant = 'neutral' }: Props) => <span className={`${styles.badge} ${styles[variant]}`}>{label}</span>;
