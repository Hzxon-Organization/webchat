import { useId, type ReactNode } from 'react';
import styles from './Checkbox.module.css';

type Props = {
  label: ReactNode;
  description?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
};

/** A native checkbox in the accent color, with its label beside it. For a list row, use `CheckItem` from List. */
export function Checkbox({ label, description, checked, onChange, disabled }: Props) {
  const id = useId();
  return (
    <label className={styles.row}>
      <input
        type="checkbox"
        className={styles.box}
        checked={checked}
        disabled={disabled}
        // The row's label wraps the description too, so the name comes from the label alone.
        aria-labelledby={`${id}-l`}
        aria-describedby={description ? id : undefined}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className={styles.text}>
        <span id={`${id}-l`}>{label}</span>
        {description && (
          <span id={id} className={styles.description}>
            {description}
          </span>
        )}
      </span>
    </label>
  );
}
