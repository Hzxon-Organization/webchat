import type { ReactNode } from 'react';
import { Dialog as Modal } from '../ui/Dialog';

export function Dialog({ title, onClose, busy, children, footer }: { title: string; onClose: () => void; busy?: boolean; children: ReactNode; footer?: ReactNode }) {
  return (
    <Modal title={title} onClose={onClose} busy={busy} footer={footer}>
      {children}
    </Modal>
  );
}
