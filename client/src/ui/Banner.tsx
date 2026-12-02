import type { ReactNode } from 'react';
import { AlertIcon, CloseIcon, InfoIcon } from '../components/icons';
import { IconButton } from './IconButton';
import styles from './Banner.module.css';

type Props = {
  status: 'error' | 'warning' | 'success' | 'info';
  title: ReactNode;
  description?: ReactNode;
  /** Replaces the status's own mark. */
  icon?: ReactNode;
  /** An action, such as a small button, at the end of the banner. */
  endContent?: ReactNode;
  container?: 'div' | 'section';
  /** Shows a close button that calls this. */
  onDismiss?: () => void;
  dismissLabel?: string;
};

/** A line of status above the content it is about. */
export function Banner({ status, title, description, icon, endContent, container: Tag = 'div', onDismiss, dismissLabel = 'Dismiss' }: Props) {
  const mark = icon ?? (status === 'info' ? <InfoIcon width={18} height={18} /> : status === 'success' ? null : <AlertIcon width={18} height={18} />);
  return (
    // An error appears after something failed, so screen readers announce it at once; the rest waits its turn.
    <Tag className={`${styles.banner} ${styles[status]}`} role={status === 'error' ? 'alert' : 'status'}>
      <span className={styles.body}>
        {mark && <span className={styles.icon}>{mark}</span>}
        <span className={styles.text}>
          <strong className={styles.title}>{title}</strong>
          {description && <span className={styles.description}>{description}</span>}
        </span>
      </span>
      {endContent}
      {onDismiss && <IconButton variant="ghost" size="sm" label={dismissLabel} icon={<CloseIcon width={16} height={16} />} onClick={onDismiss} />}
    </Tag>
  );
}
