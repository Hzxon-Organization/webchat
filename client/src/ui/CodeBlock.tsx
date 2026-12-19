import { CopyIcon } from '../components/icons';
import { IconButton } from './IconButton';
import styles from './CodeBlock.module.css';

type Props = {
  code: string;
  title?: string;
  isDiff?: boolean;
  isWrapped?: boolean;
  maxHeight?: number;
  size?: 'sm' | 'md';
  hasCopyButton?: boolean;
  onCopy?: () => void;
  onCopyError?: () => void;
};

export function CodeBlock({ code, title, isDiff, isWrapped, maxHeight, size = 'md', hasCopyButton = true, onCopy, onCopyError }: Props) {
  const copy = hasCopyButton && (
    <IconButton
      variant="ghost"
      size="sm"
      label="Copy code"
      className={title ? undefined : styles.floating}
      icon={<CopyIcon width={16} height={16} />}
      onClick={() => navigator.clipboard.writeText(code).then(onCopy, onCopyError)}
    />
  );
  return (
    <div className={`${styles.block} ${size === 'sm' ? styles.sm : ''}`}>
      {title ? (
        <div className={styles.bar}>
          <span className={styles.title}>{title}</span>
          {copy}
        </div>
      ) : (
        copy
      )}
      <pre className={`${styles.pre} ${isWrapped ? styles.wrapped : ''}`} style={{ maxHeight }} tabIndex={0}>
        <code>
          {isDiff
            ? code.split('\n').map((line, i) => (
                <span key={i} className={`${styles.line} ${line.startsWith('+') ? styles.added : line.startsWith('-') ? styles.removed : ''}`}>
                  {line}
                  {'\n'}
                </span>
              ))
            : code}
        </code>
      </pre>
    </div>
  );
}
