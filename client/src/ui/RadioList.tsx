import { createContext, useContext, useId, type ReactNode } from 'react';
import styles from './RadioList.module.css';

/** What a group hands its radios: their shared name, the picked value and the change. SegmentedControl uses it too. */
export type RadioGroup = { name: string; value: string; onChange: (value: string) => void; disabled?: boolean };
export const RadioGroupContext = createContext<RadioGroup>(null!);

type Props = Omit<RadioGroup, 'name'> & { label: string; children: ReactNode };

/** A choice of one among a few options that each need a line of explanation. */
export function RadioList({ label, children, ...group }: Props) {
  const name = useId();
  return (
    <fieldset className={styles.list} disabled={group.disabled}>
      <legend className={styles.legend}>{label}</legend>
      <RadioGroupContext.Provider value={{ ...group, name }}>{children}</RadioGroupContext.Provider>
    </fieldset>
  );
}

export function RadioListItem({ value, label, description, disabled }: { value: string; label: string; description?: ReactNode; disabled?: boolean }) {
  const group = useContext(RadioGroupContext);
  const id = useId();
  return (
    <label className={styles.item}>
      <input
        type="radio"
        className={styles.radio}
        name={group.name}
        value={value}
        checked={group.value === value}
        disabled={disabled}
        // The row's label wraps the description too, so the name comes from the label alone.
        aria-labelledby={`${id}-l`}
        aria-describedby={description ? id : undefined}
        onChange={() => group.onChange(value)}
      />
      <span className={styles.text}>
        <span id={`${id}-l`} className={styles.label}>
          {label}
        </span>
        {description && (
          <span id={id} className={styles.description}>
            {description}
          </span>
        )}
      </span>
    </label>
  );
}
