import type { ButtonHTMLAttributes, ReactNode } from 'react';
import styles from './IconButton.module.css';

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  icon: ReactNode;
  /** The button's name for screen readers, and its tooltip. */
  label: string;
  size?: 'sm' | 'md';
  variant?: 'secondary' | 'ghost' | 'primary';
};

const VARIANT = { secondary: 'btn-secondary', ghost: '', primary: `btn-primary ${styles.primary}` };

/** A button that shows only an icon, on the global `.btn` set in styles/base.css. */
export function IconButton({ icon, label, size = 'md', variant = 'secondary', className, ...button }: Props) {
  return (
    <button
      type="button"
      {...button}
      aria-label={label}
      title={label}
      className={['btn btn-icon', VARIANT[variant], size === 'sm' && 'sm', className].filter(Boolean).join(' ')}
    >
      {icon}
    </button>
  );
}
