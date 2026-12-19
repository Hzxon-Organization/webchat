import styles from './Badge.module.css';

type Props = { label: string | number; variant?: 'neutral' | 'info' | 'success' | 'warning' | 'error' };

export const Badge = ({ label, variant = 'neutral' }: Props) => <span className={`${styles.badge} ${styles[variant]}`}>{label}</span>;
