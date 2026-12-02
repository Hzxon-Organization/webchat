import { useId, type InputHTMLAttributes } from 'react';
import styles from './Field.module.css';

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange'> & {
  label: string;
  description?: string;
  onChange: (value: string) => void;
};

/** A labelled text field. Unlike Astryx's, it passes `required` and `maxLength` to the input. */
export function Field({ label, description, onChange, ...input }: Props) {
  const id = useId();
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>
        {label}
      </label>
      <input
        {...input}
        id={id}
        className={`field-input ${styles.input}`}
        aria-describedby={description ? `${id}-d` : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {description && (
        <p id={`${id}-d`} className={styles.description}>
          {description}
        </p>
      )}
    </div>
  );
}
