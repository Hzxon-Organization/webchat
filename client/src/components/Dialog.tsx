import type { ReactNode } from 'react';
import { Dialog as Modal } from '../ui/Dialog';

export function Dialog({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  return (
    <Modal title={title} onClose={onClose} footer={footer}>
      {children}
    </Modal>
  );
}
