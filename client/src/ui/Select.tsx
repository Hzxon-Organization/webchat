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
  placeholder?: string;
  size?: 'sm' | 'md';
};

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
            <option key={o.value} value={o.value} disabled={o.disabled}>
              {o.description ? `${o.label} (${o.description})` : o.label}
            </option>
          ))}
        </select>
      </span>
    </div>
  );
}
