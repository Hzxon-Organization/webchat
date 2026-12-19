import { RunStep } from '@webchat/board-kit';

const column = { display: 'flex', flexDirection: 'column', gap: 14, width: 400, padding: 16, background: 'var(--lane)' } as const;

export const FromTheAgent = () => (
  <aside className="peek-run" style={column}>
    <RunStep time="12:41">Read the card, server/push.ts and its tests</RunStep>
  </aside>
);

export const FromTheOwner = () => (
  <aside className="peek-run" style={column}>
    <RunStep time="12:40" isMine>
      Run K-12: Drop bad push keys
    </RunStep>
  </aside>
);

export const Failure = () => (
  <aside className="peek-run" style={column}>
    <RunStep time="1:02" isFailed>
      I could not run K-12: the tests fail in push.test.ts.
    </RunStep>
  </aside>
);
