import { HistoryIcon, IconButton, PencilIcon, PlayIcon, StopIcon, TrashIcon } from '@webchat/board-kit';

const row = { display: 'flex', gap: 4, alignItems: 'center' } as const;
const act = () => undefined;

export const CardTools = () => (
  <div style={row}>
    <IconButton variant="ghost" size="sm" label="Edit card" icon={<PencilIcon width={18} height={18} />} onClick={act} />
    <IconButton variant="ghost" size="sm" label="Card history" icon={<HistoryIcon width={18} height={18} />} onClick={act} />
    <IconButton variant="ghost" size="sm" label="Run with your agent" icon={<PlayIcon width={18} height={18} />} onClick={act} />
    <IconButton variant="ghost" size="sm" label="Delete card" icon={<TrashIcon width={18} height={18} />} onClick={act} />
  </div>
);

export const States = () => (
  <div style={row}>
    <IconButton variant="ghost" size="sm" label="Stop the run" icon={<StopIcon width={18} height={18} />} onClick={act} />
    <IconButton variant="ghost" size="sm" label="Edit card" icon={<PencilIcon width={18} height={18} />} disabled onClick={act} />
    <IconButton variant="primary" label="Send" icon={<PlayIcon width={18} height={18} />} onClick={act} />
  </div>
);
