import { RunAsk } from '@webchat/board-kit';

const answer = () => undefined;
const column = { width: 400, padding: 14, border: '1px solid var(--line)', borderRadius: 12, background: 'var(--card)' } as const;

export const Question = () => (
  <div style={column}>
    <RunAsk text="npm install minisearch" days={7} onAnswer={answer} />
  </div>
);

export const Answered = () => (
  <div style={column}>
    <RunAsk text="Write outside the folder: ~/.npmrc" days={3} isDisabled onAnswer={answer} />
  </div>
);
