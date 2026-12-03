import styles from './StatusDot.module.css';

type Props = { variant: 'success' | 'warning' | 'error' | 'neutral'; label: string };

/** A colored dot whose meaning screen readers hear and a pointer sees as a tooltip. */
export const StatusDot = ({ variant, label }: Props) => <span role="img" aria-label={label} title={label} className={`${styles.dot} ${styles[variant]}`} />;
