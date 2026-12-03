// The sessions the user's terminal started in a connected folder, which they go on with here (R-072).
// The agent lists them only for a harness that runs in the user's own setup, where it can resume
// one in that folder. Titles are the harness's own text, shown as plain text.
import { useState } from 'react';
import type { ProjectDTO, UserDTO } from '../../../shared/types';
import { useAgentChat } from '../agents';
import { askAgent, askSessions } from '../chat';
import { actions, useAppState } from '../store';
import { List, ListItem } from '../ui/List';
import { formatAgo } from './format';
import styles from './Agents.module.css';

export function TerminalSessions({ agent, project, repo }: { agent: UserDTO; project?: ProjectDTO; repo: string }) {
  const chat = useAgentChat(agent);
  const [asked, setAsked] = useState<string>();
  // Only the answer to this pane's ask, for the repository it named.
  const answer = useAppState((s) =>
    asked && chat ? s.messages[chat.id]?.findLast((m) => m.senderId === agent.id && m.sessionList?.to === asked)?.sessionList : undefined,
  );
  if (!asked)
    return (
      <button type="button" className="btn btn-ghost sm" onClick={() => void askSessions(agent.id, repo).then(setAsked)}>
        Sessions from your terminal
      </button>
    );
  if (!answer) return <p className={styles.muted}>Asking your agent for its sessions in {repo}…</p>;
  if (!answer.harness) return <p className={styles.muted}>Turn on your own setup for a coding agent in my settings to go on with a terminal’s session here.</p>;
  if (!answer.sessions.length) return <p className={styles.muted}>No sessions of {answer.harness} in {repo} on your machine.</p>;
  return (
    <List header={`${answer.harness} sessions in ${repo}`} isFlush>
      {answer.sessions.map((s) => (
        <ListItem
          key={s.id}
          label={s.title}
          description={formatAgo(s.at)}
          onClick={async () =>
            actions.setAgentsOpen(true, await askAgent(agent.id, project?.id, repo, 'Go on with this session from my terminal.', { harness: answer.harness, own: true, resume: s.id }))
          }
        />
      ))}
    </List>
  );
}
