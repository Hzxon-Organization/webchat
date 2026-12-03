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

/** An on/off setting: the label at the start, the switch at the end, and a tap anywhere on the row flips it. */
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
        // The row's label wraps the description too, so the name comes from the label alone.
        aria-labelledby={`${id}-l`}
        aria-describedby={description ? `${id}-d` : undefined}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className={styles.track} aria-hidden="true" />
    </label>
  );
}
