import type { ReactNode } from 'react';
import { AlertIcon, CloseIcon, InfoIcon } from '../components/icons';
import { IconButton } from './IconButton';
import styles from './Banner.module.css';

type Props = {
  status: 'error' | 'warning' | 'success' | 'info';
  title: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  endContent?: ReactNode;
  container?: 'div' | 'section';
  onDismiss?: () => void;
  dismissLabel?: string;
};

export function Banner({ status, title, description, icon, endContent, container: Tag = 'div', onDismiss, dismissLabel = 'Dismiss' }: Props) {
  const mark = icon ?? (status === 'info' ? <InfoIcon width={18} height={18} /> : status === 'success' ? null : <AlertIcon width={18} height={18} />);
  return (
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
