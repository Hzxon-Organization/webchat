import { useState } from 'react';
import type { ProjectDTO, UserDTO } from '../../../shared/types';
import { useAgentChat } from '../agents';
import { askAgent, askSessions } from '../chat';
import { actions, useAppState } from '../store';
import { List, ListItem } from '../ui/List';
import { formatAgo } from './format';
import styles from './Agents.module.css';

export function TerminalSessions(props: { agent: UserDTO; project?: ProjectDTO; repo: string }) {
  const [asked, setAsked] = useState<string>();
  return asked ? (
    <SessionLists {...props} asked={asked} />
  ) : (
    <button type="button" className="btn btn-ghost sm" onClick={() => void askSessions(props.agent.id, props.repo).then(setAsked)}>
      Sessions from your terminal
    </button>
  );
}

export function SessionLists({ agent, project, repo, asked }: { agent: UserDTO; project?: ProjectDTO; repo: string; asked: string }) {
  const chat = useAgentChat(agent);
  const answers = useAppState((s) => (chat ? s.messages[chat.id] : undefined))?.flatMap((m) => (m.sessionList && m.senderId === agent.id && m.sessionList.to === asked ? [m.sessionList] : []));
  if (!answers?.length) return <p className={styles.muted}>Asking your agent for its sessions in {repo}…</p>;
  return (
    <>
      {answers.some((a) => a.sessions.length > 0) && <p className={styles.muted}>Close a session in your terminal before you go on with it here. Two programs on one session would both write to it.</p>}
      {answers.map((answer) =>
        answer.sessions.length ? (
          <List key={answer.harness} header={`${answer.harness} sessions in ${repo}`} isFlush>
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
        ) : (
          <p key={answer.harness} className={styles.muted}>
            {answer.failed ? `Your agent could not read the sessions of ${answer.harness} in ${repo}.` : `No sessions of ${answer.harness} in ${repo} on your machine.`}
          </p>
        ),
      )}
    </>
  );
}
