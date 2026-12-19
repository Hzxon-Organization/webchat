import { Tag } from '@webchat/board-kit';

const row = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } as const;

export const Tones = () => (
  <div style={row}>
    <Tag tone="ok">Approved</Tag>
    <Tag tone="warn">Waiting for your word</Tag>
    <Tag tone="danger">Couldn't finish</Tag>
    <Tag tone="info">Proposal</Tag>
    <Tag tone="muted">Not checked by an agent yet</Tag>
  </div>
);

export const RunStates = () => (
  <div style={row}>
    <Tag tone="muted">Waiting for the agent</Tag>
    <Tag tone="info">Working…</Tag>
    <Tag tone="warn">Asking you</Tag>
    <Tag tone="ok">Draft ready</Tag>
  </div>
);
