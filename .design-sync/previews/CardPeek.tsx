import { Face, CardPeek, HistoryIcon, Markdown, StateChip, TrashIcon } from '@webchat/board-kit';

const act = () => undefined;
const BODY = `**Why:** a push key that the push service rejects stays in the database. Every new message tries it again and logs an error.

**Scope:**

- Drop a key when the push service answers 410 Gone.
- Keep it on any other error, so a short outage keeps every key.

**Done when:** a 410 removes the key, and the next message sends no push to it.`;

const tools = [
  { label: 'History', icon: <HistoryIcon width={18} height={18} />, onClick: act },
  { label: 'Delete card', icon: <TrashIcon width={18} height={18} />, onClick: act },
];
const assignee = (
  <>
    <Face person={{ name: 'Ann Lee', seed: 0 }} size={20} /> Ann Lee
  </>
);

export const Running = () => (
  <CardPeek
    id="K-12"
    title="Drop bad push keys"
    tools={tools}
    facts={[
      ['Status', 'Running'],
      ['Assignee', assignee],
      ['Working on it', 'Ann Lee'],
    ]}
    onClose={act}
    isEditing={false}
    onEditing={act}
  >
    <Markdown text={BODY} />
  </CardPeek>
);

export const InReview = () => (
  <CardPeek
    id="R-40"
    title="Export a chat as a file"
    tools={tools}
    facts={[
      ['Status', <StateChip chip={{ tone: 'warn', label: 'Asks for your review' }} />],
      ['Assignee', assignee],
    ]}
    onClose={act}
    isEditing={false}
    onEditing={act}
  >
    <Markdown text={`**Why:** a team that hands in its chat as an appendix copies it by hand today.\n\n**Done when:** a channel exports as one Markdown file.`} />
  </CardPeek>
);
