import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { createPortal } from 'react-dom';
import styles from './Menu.module.css';

type TriggerProps = {
  ref: Ref<HTMLButtonElement>;
  onClick: () => void;
  onKeyDown: (event: KeyboardEvent) => void;
  'aria-haspopup': 'menu';
  'aria-expanded': boolean;
  'aria-controls': string | undefined;
};

type Props = {
  /** Spread the props on the button that opens the menu. */
  renderTrigger: (trigger: TriggerProps) => ReactNode;
  children: ReactNode;
  /** `below` opens under the trigger, start edges aligned, and `below-end` with end edges aligned;
   * `above` opens over it, or below when there is no room; `end` opens beside it, bottom edges
   * aligned, or below when there is no room. */
  placement?: 'below' | 'below-end' | 'above' | 'end';
  /** A CSS width; the menu is at least 220px wide by default. */
  width?: string;
  maxHeight?: number;
};

const Close = createContext<() => void>(() => {});
const Radio = createContext<{ value: string; onChange: (value: string) => void } | null>(null);

const ITEMS = '[role^="menuitem"]';
const GAP = 4;
const EDGE = 8;

/** A dropdown menu on the ARIA menu pattern: the arrow keys, Home and End move between items,
 * Escape closes it and returns focus to the trigger, and a click outside closes it. */
export function Menu({ renderTrigger, children, placement = 'below', width, maxHeight = 400 }: Props) {
  // Which item takes the focus on open: ArrowUp on the trigger starts from the last one.
  const [open, setOpen] = useState<'first' | 'last' | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();

  const close = (refocus: boolean) => {
    setOpen(null);
    if (refocus) trigger.current?.focus();
  };

  // A portal with fixed coordinates, so no parent's overflow or stacking clips the menu. The
  // Popover API would do this, but iOS 15.4 lacks it (D-052).
  useLayoutEffect(() => {
    if (!open) return;
    const box = menu.current!;
    const at = trigger.current!.getBoundingClientRect();
    // With no room beside the trigger, such as on a phone, it opens below instead.
    const beside = placement === 'end' && at.right + GAP + box.offsetWidth <= innerWidth - EDGE;
    const above = placement === 'above' && at.top - GAP - box.offsetHeight >= EDGE;
    const top = beside ? at.bottom - box.offsetHeight : above ? at.top - GAP - box.offsetHeight : at.bottom + GAP;
    const left = beside ? at.right + GAP : placement === 'below-end' ? at.right - box.offsetWidth : at.left;
    box.style.top = `${Math.max(EDGE, Math.min(top, innerHeight - box.offsetHeight - EDGE))}px`;
    box.style.left = `${Math.max(EDGE, Math.min(left, innerWidth - box.offsetWidth - EDGE))}px`;
    const items = box.querySelectorAll<HTMLElement>(ITEMS);
    items[open === 'first' ? 0 : items.length - 1]?.focus();
  }, [open, placement]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !trigger.current?.contains(target)) close(false);
    };
    // The coordinates hold only for the window they were measured in.
    const resize = () => close(false);
    document.addEventListener('pointerdown', outside);
    window.addEventListener('resize', resize);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('resize', resize);
    };
  }, [open]);

  const onMenuKey = (event: KeyboardEvent) => {
    const items = [...menu.current!.querySelectorAll<HTMLElement>(ITEMS)];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const go = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[event.key];
    if (go !== undefined) {
      event.preventDefault();
      items.at(go % items.length)?.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      // A menu inside a dialog closes alone, not with the dialog.
      event.stopPropagation();
      close(true);
    } else if (event.key === 'Tab') {
      close(false);
    }
  };

  return (
    <>
      {renderTrigger({
        ref: trigger,
        onClick: () => (open ? close(false) : setOpen('first')),
        onKeyDown: (event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
          event.preventDefault();
          setOpen(event.key === 'ArrowDown' ? 'first' : 'last');
        },
        'aria-haspopup': 'menu',
        'aria-expanded': !!open,
        'aria-controls': open ? id : undefined,
      })}
      {open &&
        createPortal(
          <div
            ref={menu}
            id={id}
            role="menu"
            className={styles.menu}
            style={{ width, maxHeight: `min(${maxHeight}px, calc(100dvh - ${2 * EDGE}px))` }}
            onKeyDown={onMenuKey}
          >
            <Close.Provider value={() => close(true)}>{children}</Close.Provider>
          </div>,
          // Inside a modal dialog only the top layer takes clicks, so the menu joins the dialog.
          trigger.current?.closest('dialog') ?? document.body,
        )}
    </>
  );
}

/** Items under a small heading. */
export function MenuGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={title}>
      <div className={styles.heading} aria-hidden>
        {title}
      </div>
      {children}
    </div>
  );
}

export function MenuDivider() {
  return <div role="separator" className={styles.divider} />;
}

// The pointer moves the focus too, so one row is lit, not the hovered one and the focused one.
const focusSelf = (event: { currentTarget: HTMLElement }) => event.currentTarget.focus();

type ItemProps = {
  label: string;
  icon?: ReactNode;
  description?: string;
  /** Shown at the end of the row, such as a check mark or an unread dot. */
  end?: ReactNode;
  destructive?: boolean;
  /** Makes it a radio item; only MenuRadioItem sets it. */
  checked?: boolean;
  onClick: (event: MouseEvent) => void;
};

export function MenuItem({ label, icon, description, end, destructive, checked, onClick }: ItemProps) {
  const close = useContext(Close);
  return (
    <button
      type="button"
      role={checked === undefined ? 'menuitem' : 'menuitemradio'}
      aria-checked={checked}
      tabIndex={-1}
      className={`${styles.item} ${destructive ? styles.destructive : ''}`}
      onMouseMove={focusSelf}
      // The trigger has the focus back before onClick runs, so a dialog it opens returns there.
      onClick={(event) => {
        close();
        onClick(event);
      }}
    >
      {icon && <span className={styles.icon}>{icon}</span>}
      <span className={styles.text}>
        {label}
        {description && <span className={styles.description}>{description}</span>}
      </span>
      {end}
    </button>
  );
}

/** Radio items: one of them is checked. */
export function MenuRadioGroup({ label, value, onChange, children }: { label: string; value: string; onChange: (value: string) => void; children: ReactNode }) {
  return (
    <div role="group" aria-label={label}>
      <Radio.Provider value={{ value, onChange }}>{children}</Radio.Provider>
    </div>
  );
}

export function MenuRadioItem({ value, label, icon, description }: { value: string; label: string; icon?: ReactNode; description?: string }) {
  const radio = useContext(Radio)!;
  const checked = radio.value === value;
  const check = (
    <svg className={styles.check} viewBox="0 0 24 24" width="16" height="16" aria-hidden>
      <path d="M20 6 9 17l-5-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
  return <MenuItem label={label} icon={icon} description={description} checked={checked} end={checked && check} onClick={() => radio.onChange(value)} />;
}
