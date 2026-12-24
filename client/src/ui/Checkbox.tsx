import { useId, type ReactNode } from 'react';
import styles from './Checkbox.module.css';

type Props = {
  label: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
};

export function Checkbox({ label, checked, onChange, disabled }: Props) {
  const id = useId();
  return (
    <label className={styles.row}>
      <input
        type="checkbox"
        className={styles.box}
        checked={checked}
        disabled={disabled}
        aria-labelledby={`${id}-l`}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span id={`${id}-l`} className={styles.text}>
        {label}
      </span>
    </label>
  );
}
