import { createElement, useId, type ReactNode } from 'react';
import styles from './List.module.css';

type ListProps = {
  header?: string;
  hasDividers?: boolean;
  listStyle?: 'decimal';
  isFlush?: boolean;
  children: ReactNode;
};

export function List({ header, hasDividers, listStyle, isFlush, children }: ListProps) {
  const id = useId();
  const Tag = listStyle === 'decimal' ? 'ol' : 'ul';
  const list = (
    <Tag
      className={[styles.list, hasDividers && styles.dividers, listStyle && styles.decimal, isFlush && styles.flush].filter(Boolean).join(' ')}
      aria-labelledby={header ? id : undefined}
    >
      {children}
    </Tag>
  );
  if (!header) return list;
  return (
    <div className={`${styles.group} ${isFlush ? styles.flush : ''}`}>
      <p id={id} className={styles.header}>
        {header}
      </p>
      {list}
    </div>
  );
}

type ItemProps = {
  label: ReactNode;
  description?: ReactNode;
  startContent?: ReactNode;
  endContent?: ReactNode;
  onClick?: () => void;
  href?: string;
  target?: string;
  rel?: string;
  isSelected?: boolean;
  disabled?: boolean;
};

export function ListItem({ label, description, startContent, endContent, onClick, href, target, rel, isSelected, disabled }: ItemProps) {
  const main = (
    <>
      {startContent && <span className={styles.start}>{startContent}</span>}
      <span className={styles.text}>
        <span className={styles.label}>{label}</span>
        {description && <span className={styles.description}>{description}</span>}
      </span>
    </>
  );
  const cls = `${styles.main} ${isSelected ? styles.selected : ''}`;
  return (
    <li className={styles.row}>
      {href || onClick ? (
        createElement(
          href ? 'a' : 'button',
          href
            ? { className: `${cls} ${styles.action}`, href, target, rel }
            : { type: 'button', className: `${cls} ${styles.action}`, onClick, disabled, 'aria-current': isSelected || undefined },
          main,
        )
      ) : (
        <span className={cls}>{main}</span>
      )}
      {endContent && <span className={styles.end}>{endContent}</span>}
    </li>
  );
}

type CheckItemProps = {
  label: string;
  description?: ReactNode;
  start?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  isCheckboxEnd?: boolean;
};

export function CheckItem({ label, description, start, checked, onChange, disabled, isCheckboxEnd }: CheckItemProps) {
  const id = useId();
  const box = (
    <input
      type="checkbox"
      className={styles.checkbox}
      checked={checked}
      disabled={disabled}
      aria-labelledby={`${id}-l`}
      aria-describedby={description ? `${id}-d` : undefined}
      onChange={(event) => onChange(event.target.checked)}
    />
  );
  return (
    <li className={styles.row}>
      <label className={`${styles.main} ${styles.action} ${disabled ? styles.off : ''}`}>
        {!isCheckboxEnd && box}
        {start && <span className={styles.start}>{start}</span>}
        <span className={styles.text}>
          <span id={`${id}-l`} className={styles.label}>
            {label}
          </span>
          {description && (
            <span id={`${id}-d`} className={styles.description}>
              {description}
            </span>
          )}
        </span>
        {isCheckboxEnd && box}
      </label>
    </li>
  );
}
