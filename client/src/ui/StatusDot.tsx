import styles from './StatusDot.module.css';

type Props = { variant: 'success' | 'warning' | 'error' | 'neutral'; label: string };

export const StatusDot = ({ variant, label }: Props) => <span role="img" aria-label={label} title={label} className={`${styles.dot} ${styles[variant]}`} />;
