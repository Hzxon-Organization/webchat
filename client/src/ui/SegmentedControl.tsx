import { useContext, useId, type ReactNode } from 'react';
import { RadioGroupContext, type RadioGroup } from './RadioList';
import a11y from './Hidden.module.css';
import styles from './SegmentedControl.module.css';

type Props = Omit<RadioGroup, 'name'> & { label: string; size?: 'sm' | 'md'; children: ReactNode };

/** A few views of the same thing, side by side; native radios give it arrow keys and one tab stop. */
export function SegmentedControl({ label, size = 'md', children, ...group }: Props) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label={label} aria-disabled={group.disabled || undefined} className={`${styles.track} ${size === 'sm' ? styles.sm : ''}`}>
      <RadioGroupContext.Provider value={{ ...group, name }}>{children}</RadioGroupContext.Provider>
    </div>
  );
}

export function SegmentedControlItem({ value, label, icon, isLabelHidden }: { value: string; label: string; icon?: ReactNode; isLabelHidden?: boolean }) {
  const group = useContext(RadioGroupContext);
  return (
    <label className={styles.item} title={isLabelHidden ? label : undefined}>
      <input
        type="radio"
        className={a11y.hidden}
        name={group.name}
        value={value}
        checked={group.value === value}
        disabled={group.disabled}
        aria-label={isLabelHidden ? label : undefined}
        onChange={() => group.onChange(value)}
      />
      <span className={styles.segment}>
        {icon}
        {!isLabelHidden && label}
      </span>
    </label>
  );
}
