import { Tag } from '@webchat/board-kit';

const row = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' } as const;

export const Tones = () => (
  <div style={row}>
    <Tag tone="ok">Approved</Tag>
    <Tag tone="warn">Changes requested</Tag>
    <Tag tone="danger">Checks failed</Tag>
    <Tag tone="info">Open</Tag>
    <Tag tone="muted">Draft</Tag>
  </div>
);
