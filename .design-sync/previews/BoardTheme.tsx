import { BoardGroup, BoardTheme, CardRow } from '@webchat/board-kit';

const ann = { name: 'Ann Lee', seed: 1 };
const rafi = { name: 'Rafi Hart', seed: 3 };
const open = () => undefined;
const pick = (
  <button type="button" className="board-small-button" onClick={open}>
    Pick
  </button>
);

const board = (
  <div className="board-list" style={{ width: 960, height: 400, background: 'var(--panel)', color: 'var(--text)' }}>
    <BoardGroup name="Your move" kind="you" count={1}>
      <CardRow id="K-12" title="Drop bad push keys" owner={ann} chip={{ tone: 'warn', label: 'Asking you' }} pull={{ number: 214, state: 'draft' }} onOpen={open} />
    </BoardGroup>
    <BoardGroup name="In review" kind="review" count={1}>
      <CardRow id="R-31" title="Pin messages in channels" owner={rafi} pull={{ number: 205, state: 'review' }} onOpen={open} />
    </BoardGroup>
    <BoardGroup name="Ready" kind="ready" count={1}>
      <CardRow id="R-40" title="Export a chat as a file" owner={null} action={pick} onOpen={open} />
    </BoardGroup>
  </div>
);

export const Light = () => <BoardTheme>{board}</BoardTheme>;
