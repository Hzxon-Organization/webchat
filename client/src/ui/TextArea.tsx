import { useId, type TextareaHTMLAttributes } from 'react';
import styles from './Field.module.css';
import own from './TextArea.module.css';

type Props = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange'> & {
  label: string;
  isLabelHidden?: boolean;
  description?: string;
  onChange: (value: string) => void;
};

/** A labelled box for several lines of text; Field's sibling, on its styles. */
export function TextArea({ label, isLabelHidden, description, onChange, ...textarea }: Props) {
  const id = useId();
  return (
    <div className={styles.field}>
      {!isLabelHidden && (
        <label className={styles.label} htmlFor={id}>
          {label}
        </label>
      )}
      <textarea
        {...textarea}
        id={id}
        aria-label={isLabelHidden ? label : undefined}
        className={`field-input ${styles.input} ${own.textarea}`}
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
