import { useState } from 'react';
import { ConfirmDialog } from '../ui/ConfirmDialog';

type Ask = {
  title: string;
  body: string;
  confirmLabel: string;
  destructive?: boolean;
};

let show: ((ask: Ask, done: (yes: boolean) => void) => void) | null = null;

export function confirmAction(ask: Ask): Promise<boolean> {
  return new Promise((done) => show!(ask, done));
}

export async function closeTyped(typed: boolean, onClose: () => void) {
  if (!typed || (await confirmAction({ title: 'Discard what you typed?', body: 'It is lost.', confirmLabel: 'Discard' }))) onClose();
}

export function ConfirmHost() {
  const [open, setOpen] = useState<{
    ask: Ask;
    done: (yes: boolean) => void;
  } | null>(null);
  show = (ask, done) => setOpen({ ask, done });
  if (!open) return null;
  const close = (yes: boolean) => {
    open.done(yes);
    setOpen(null);
  };
  return (
    <ConfirmDialog
      {...open.ask}
      destructive={open.ask.destructive !== false}
      onConfirm={() => close(true)}
      onCancel={() => close(false)}
    />
  );
}
