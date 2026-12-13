// A card's brief before its owner hands it to their agent (R-035, D-105): the card and the
// decisions it follows, with each passage a teammate wrote marked. It opens on the card as the board
// shows it, with each link's address and the lines the board hides, and Source shows the raw text
// the agent gets (D-3). The page signs a hash of exactly that text into the request, so the agent
// refuses to run it once the card or a decision changed.
import { useEffect, useMemo, useState } from 'react';
import { CHECKED, checkBlock, parseCard, REVIEW, SESSION, type Card, type DocSection } from '../../../shared/board';
import { textHash } from '../../../shared/e2ee';
import { briefText, isHeld, runsCards, takesRunControls, type UserDTO } from '../../../shared/types';
import { asleep, ownAgents, seatFor, seatKey, short, WAKE, type Seat } from '../agents';
import { afterWarnings, boardDocs, otherRun, startable, waitingFace, workingStatus } from '../board';
import { requestRun } from '../chat';
import { useLinkedRepos } from '../linkedRepos';
import { boardCards, loadSections } from '../docs';
import { actions, senderName, useAppState, type State } from '../store';
import { Banner } from '../ui/Banner';
import { Select } from '../ui/Select';
import { SegmentedControl, SegmentedControlItem } from '../ui/SegmentedControl';
import styles from './Agents.module.css';
import { HarnessPicker, ModelButton, useStartPick } from './HarnessPicker';
import { Markdown } from './Markdown';
import { CardView } from './SessionCard';
import { SetupButton } from './SessionControls';

const NONE: string[] = [];

// The lines the board hides or folds, which the agent still reads.
const MARKS = [CHECKED, REVIEW, SESSION];
const marked = (line: string) => MARKS.some((m) => m.test(line.trim()));

/** The card as the board shows it, from the text the agent gets, with the lines the board hides in small print under it (D-3). */
function Preview({ card }: { card: Card }) {
  const shown = parseCard({ ...card, text: card.written });
  const lines = shown.body.split('\n');
  const hidden = lines.filter(marked);
  return (
    <div className={styles.brief}>
      <CardView card={shown} body={lines.filter((l) => !marked(l)).join('\n').trim()} urls />
      {hidden.length > 0 && <p className={styles.finePrint}>{hidden.map((l) => l.trim()).join('\n')}</p>}
    </div>
  );
}

/** Where an agent may run a card: each repository the project links, then each it has a folder of, once, since GitHub ignores case in names. */
export function seatsOf(agent: UserDTO, linked: string[]) {
  const repos = [...linked, ...agent.agentRepos.map((s) => s.repo)];
  return repos.filter((repo, i) => repos.findIndex((r) => r.toLowerCase() === repo.toLowerCase()) === i).flatMap((repo) => seatFor(agent, repo) ?? []);
}

/** Why a brief has no seat. An agent in the team has none while the team links no repository and the agent has no folder of one. */
export const noSeat = (inTeam: boolean, isOwner: boolean) =>
  inTeam
    ? `This team links no GitHub repository, so your agent has nowhere to work. ${isOwner ? 'Link one' : 'Ask the team’s owner to link one'}, then start.`
    : 'Your agent is not in this team. Add it under the team’s people, then start.';

export function AgentBrief({ brief }: { brief: NonNullable<State['agentBrief']> }) {
  const docs = useAppState((s) => s.docs);
  const conversations = useAppState((s) => s.conversations);
  const projects = useAppState((s) => s.projects);
  const users = useAppState((s) => s.users);
  const meId = useAppState((s) => s.me?.id);
  const meName = useAppState((s) => s.me?.displayName ?? '');
  const doc = docs[brief.docId];
  const decisionsDoc = boardDocs(docs, conversations, brief.projectId).decisions;
  const [loaded, setLoaded] = useState<{ card?: Card; decisions: DocSection[] } | null>(null);
  const [picked, setPicked] = useState('');
  const [view, setView] = useState('preview');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // The repositories the project links (D-050), where an agent with no folder of one clones it first (R-036).
  const linked = useLinkedRepos([brief.projectId])[brief.projectId]?.repos ?? NONE;

  // The card and the decisions as they are now, again whenever either doc changes. The agent reads
  // only the sections that open, so the page leaves out the others too.
  useEffect(() => {
    let live = true;
    void Promise.all([doc ? boardCards(doc) : [], decisionsDoc ? loadSections(decisionsDoc) : []]).then(
      ([cards, decisions]) =>
        live &&
        setLoaded({ card: cards.find((c) => c.id === brief.section), decisions: decisions.filter((d) => !d.failed) }),
      (err: Error) => live && setError(err.message),
    );
    return () => {
      live = false;
    };
  }, [doc?.version, decisionsDoc?.version, brief.section]);

  const held = useMemo(() => (loaded?.decisions ?? []).filter((d) => isHeld(d.text)), [loaded]);
  const by = (authorId: number | undefined) =>
    authorId === undefined || authorId === meId ? null : senderName(users, authorId, 'Someone');
  const others = [...new Set(held.map((d) => by(d.authorId)).filter((n): n is string => n !== null))];
  // The agent must be in the card's project to read it. It runs in a repository the project links, or one it has a folder for.
  const members = projects[brief.projectId]?.memberIds;
  const mine = useMemo(() => ownAgents(users, meId).filter((agent) => members?.includes(agent.id)), [users, meId, members]);
  const inProject = useMemo(() => mine.flatMap((agent) => seatsOf(agent, linked)), [mine, linked]);
  const isOwner = projects[brief.projectId]?.ownerId === meId;
  const manyRepos = new Set(inProject.map((s) => s.repo.toLowerCase())).size > 1;
  const can = (s: Seat) => s.online && runsCards(s.protocol);
  const seat = inProject.find((s) => seatKey(s) === picked) ?? inProject.find(can) ?? inProject[0];
  // The run's model, effort and permission mode, as the ask box picks them for a question (R-094).
  const { list, harness, pick, model, effort, mode, setMode, button } = useStartPick(seat?.agent);
  const controls = !!seat && takesRunControls(seat.protocol) && !!harness;
  const lock = doc?.locks.find((l) => l.section === brief.section && l.userId !== meId);

  let blocked = '';
  const unclear = loaded?.card && checkBlock(loaded.card);
  // The brief's hash covers the status line, so a run that starts after this check makes the agent refuse (D-105).
  if (loaded?.card && otherRun(loaded.card.status, meName))
    blocked = `The card says “${loaded.card.status}”, so another run of it goes or waits for review. Start once its status changes.`;
  // Not before the cards its After line names are Done or Fixed (R-048).
  else if (loaded?.card?.waits)
    blocked = `${waitingFace(loaded.card.waits)}, which must be Done or Fixed first. ${afterWarnings(loaded.card.waits).join(' ')}`.trim();
  // Not while it holds what only its owner may write, and only from where a run may start (the card-owner decision).
  else if (loaded?.card?.refused)
    blocked = 'Someone changed this card in a way only its owner can. Move or edit it first.';
  // Not before a check clears it, which only a new check does (R-089).
  else if (unclear) blocked = unclear;
  // A run of the user's own that never reported back starts again, as it could before lanes.
  else if (loaded?.card && !startable(loaded.card, meName) && loaded.card.status !== workingStatus(meName))
    blocked =
      loaded.card.owner === undefined
        ? 'Only an open or Ready card runs.'
        : 'Only a Ready card runs, and only its owner marks it ready.';
  else if (!seat) blocked = noSeat(mine.length > 0, isOwner);
  else if (!seat.online) blocked = `${asleep(seat.lastSeen)}. ${WAKE}`;
  else if (!runsCards(seat.protocol))
    blocked = `${short(seat.repo)} can’t take cards yet. Link a coding agent in Agent settings, then add its folder with Choose… in New project in the agents window, which you approve here. Running webchat-agent status says what is missing.`;
  else if (lock)
    blocked = `${senderName(users, lock.userId)} is editing this card. Start once they are done, so your agent gets all of it.`;

  async function start() {
    if (!loaded?.card || !seat) return;
    setBusy(true);
    setError('');
    try {
      const hash = await textHash(
        briefText(
          loaded.card.written,
          loaded.decisions.map((d) => d.text),
        ),
      );
      actions.setAgentsOpen(true, await requestRun(brief.docId, loaded.card, seat.agent, seat.repo, hash, harness, controls ? { ...(model && { model }), ...(effort && { effort }), mode } : {}));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const card = loaded?.card;
  return (
    <div className="messages agents-list-view">
      <div className="agents-brief">
        <div className={styles.briefHead}>
          <p className="agents-draft-head">What your agent will follow</p>
          {loaded?.card && (
            <SegmentedControl label="Show the brief as" size="sm" value={view} onChange={setView}>
              <SegmentedControlItem value="preview" label="Preview" />
              <SegmentedControlItem value="source" label="Source" />
            </SegmentedControl>
          )}
        </div>
        {!loaded ? (
          <p className={styles.muted}>Loading the card…</p>
        ) : !card ? (
          <Banner status="error" title="This card is no longer on the board." />
        ) : (
          <>
            <p className="agents-draft-label">
              The card{by(card.authorId) ? ` · last written by ${by(card.authorId)}` : ''}
            </p>
            {view === 'source' ? <pre className="agents-brief-text">{card.written.trim()}</pre> : <Preview card={card} />}
            {held.length > 0 && (
              <details>
                <summary className="agents-draft-label">
                  Follows {held.length} {held.length === 1 ? 'decision' : 'decisions'}
                  {others.length > 0 &&
                    ` · ${held.filter((d) => by(d.authorId)).length} with text by ${others.join(' or ')}`}
                </summary>
                {held.map((d) => (
                  <div key={d.id}>
                    {by(d.authorId) && <p className="agents-draft-label">By {by(d.authorId)}</p>}
                    {view === 'source' ? (
                      <pre className="agents-brief-text">{d.text.trim()}</pre>
                    ) : (
                      <div className={`${styles.brief} ${styles.cardText}`}>
                        <Markdown text={d.text.trim()} urls />
                      </div>
                    )}
                  </div>
                ))}
              </details>
            )}
            <p className="agents-hint">
              Your agent follows this text with your GitHub login. To change what it does, edit the card.
            </p>
            {inProject.length > 1 ? (
              <Select
                label="Runs on"
                value={seat ? seatKey(seat) : ''}
                onChange={setPicked}
                // Each run starts from origin's newest commit, so machines differ only in where it runs.
                options={inProject.map((s) => ({
                  value: seatKey(s),
                  label: `${s.agent.displayName}${manyRepos ? ` · ${short(s.repo)}` : ''}${can(s) ? (s.noFolder ? ' (clones first)' : '') : ' (not ready)'}`,
                }))}
              />
            ) : (
              seat && <p className="agents-repo">Runs in {short(seat.repo)}</p>
            )}
            {controls ? (
              <div className="agents-repo">
                with
                {button && <ModelButton {...button} />}
                <SetupButton own mode={mode} onMode={setMode} />
              </div>
            ) : (
              <HarnessPicker list={list} value={harness} onChange={pick} />
            )}
            {!blocked && seat?.noFolder && (
              <p className="agents-hint">
                Your machine has no copy of {short(seat.repo)} yet. Your agent asks you before it clones it.
              </p>
            )}
            {blocked && (
              <Banner
                status="warning"
                title={blocked}
                endContent={
                  !seat && mine.length > 0 && isOwner && (
                    <button type="button" className="btn btn-secondary sm" onClick={() => actions.setReposFor(brief.projectId)}>
                      Link a repository
                    </button>
                  )
                }
              />
            )}
            <div className="agents-draft-actions">
              <button type="button" className="btn btn-primary" disabled={!!blocked || busy} onClick={() => void start()}>
                Start
              </button>
            </div>
          </>
        )}
        {error && <Banner status="error" title={error} />}
      </div>
    </div>
  );
}
