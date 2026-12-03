import { useId, type SelectHTMLAttributes } from 'react';
import field from './Field.module.css';
import styles from './Select.module.css';

type Option = { value: string; label: string; description?: string; disabled?: boolean };

type Props = Omit<SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value' | 'size'> & {
  label: string;
  isLabelHidden?: boolean;
  options: Option[];
  value?: string;
  onChange: (value: string) => void;
  /** Shown while nothing is picked; it cannot be picked back. */
  placeholder?: string;
  size?: 'sm' | 'md';
};

/** A native select: the phone's own picker, and keyboard use for free. */
export function Select({ label, isLabelHidden, options, value, onChange, placeholder, size = 'md', ...select }: Props) {
  const id = useId();
  return (
    <div className={field.field}>
      {!isLabelHidden && (
        <label className={field.label} htmlFor={id}>
          {label}
        </label>
      )}
      <span className={styles.wrap}>
        <select
          {...select}
          id={id}
          aria-label={isLabelHidden ? label : undefined}
          className={`${styles.select} ${size === 'sm' ? styles.sm : ''}`}
          value={value ?? ''}
          onChange={(event) => onChange(event.target.value)}
        >
          {placeholder !== undefined && (
            <option value="" disabled>
              {placeholder}
            </option>
          )}
          {options.map((o) => (
            // A native option shows text only, so a description, such as why it is off, follows the label.
            <option key={o.value} value={o.value} disabled={o.disabled}>
              {o.description ? `${o.label} (${o.description})` : o.label}
            </option>
          ))}
        </select>
      </span>
    </div>
  );
}
