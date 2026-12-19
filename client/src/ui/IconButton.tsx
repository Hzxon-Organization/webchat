import type { ButtonHTMLAttributes, ReactNode } from 'react';
import styles from './IconButton.module.css';

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  icon: ReactNode;
  label: string;
  size?: 'sm' | 'md';
  variant?: 'secondary' | 'ghost' | 'primary';
};

const VARIANT = { secondary: 'btn-secondary', ghost: '', primary: `btn-primary ${styles.primary}` };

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
