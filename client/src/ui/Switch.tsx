import { useId, type ReactNode } from 'react';
import a11y from './Hidden.module.css';
import styles from './Switch.module.css';

type Props = {
  label: ReactNode;
  isLabelHidden?: boolean;
  description?: ReactNode;
  value: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
};

export function Switch({ label, isLabelHidden, description, value, onChange, disabled }: Props) {
  const id = useId();
  return (
    <label className={styles.row}>
      <span className={isLabelHidden ? a11y.hidden : styles.text}>
        <span id={`${id}-l`} className={styles.label}>
          {label}
        </span>
        {description && (
          <span id={`${id}-d`} className={styles.description}>
            {description}
          </span>
        )}
      </span>
      <input
        type="checkbox"
        role="switch"
        className={a11y.hidden}
        checked={value}
        disabled={disabled}
        aria-labelledby={`${id}-l`}
        aria-describedby={description ? `${id}-d` : undefined}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className={styles.track} aria-hidden="true" />
    </label>
  );
}
