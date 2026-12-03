import type { ReactNode } from 'react';
import { Dialog as Modal } from '../ui/Dialog';

/** A modal with a title, a close button, and a footer that holds its actions. */
export function Dialog({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  return (
    <Modal title={title} onClose={onClose} footer={footer}>
      {children}
    </Modal>
  );
}
