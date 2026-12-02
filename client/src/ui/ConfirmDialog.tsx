import { Dialog } from './Dialog';
import styles from './ConfirmDialog.module.css';

type Props = {
  title: string;
  body: string;
  confirmLabel: string;
  /** A red confirm button, for what cannot be undone. */
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

/** Asks before an action. Cancel takes the focus, so Enter alone never confirms a deletion. */
export function ConfirmDialog({ title, body, confirmLabel, destructive, onConfirm, onCancel }: Props) {
  return (
    <Dialog
      title={title}
      onClose={onCancel}
      width={400}
      footer={
        <>
          <button type="button" className="btn btn-secondary" data-autofocus onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className={`btn ${destructive ? 'btn-danger' : 'btn-primary'}`} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </>
      }
    >
      <p className={styles.body}>{body}</p>
    </Dialog>
  );
}
