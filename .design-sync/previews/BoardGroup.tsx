import { BoardGroup, CardRow } from '@webchat/board-kit';

const ann = { name: 'Ann Lee', seed: 1 };
const open = () => undefined;

export const YourMove = () => (
  <div style={{ width: 760 }}>
    <BoardGroup name="Your move" kind="you" count={2}>
      <CardRow id="K-12" title="Drop bad push keys" owner={ann} chip={{ tone: 'warn', label: 'Asking you' }} pull={{ number: 214, state: 'draft' }} onOpen={open} />
      <CardRow title="Bark banner for iOS 15" chip={{ tone: 'warn', label: 'Proposed task' }} onOpen={open} />
    </BoardGroup>
  </div>
);

export const Running = () => (
  <div style={{ width: 760 }}>
    <BoardGroup name="Running" kind="running" count={1}>
      <CardRow id="R-35" title="Search in channels" owner={ann} pull={{ number: 209, state: 'draft' }} onOpen={open} />
    </BoardGroup>
  </div>
);
