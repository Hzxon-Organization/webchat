import { useEffect, useState } from 'react';
import { WAITS, type Card } from '../../../shared/board';
import { cardKey, choosers, lineChoice, withChoice, type Choice } from '../../../shared/overlap';
import { chooserNames, waitsFor } from '../board';
import { boardCards, rewriteCard } from '../docs';
import type { ChatDoc } from '../e2ee/keyring';
import { actions, useAppState } from '../store';
import styles from './Agents.module.css';
import { confirmAction } from './ConfirmHost';

const CHOICES: Array<[Choice, (waits: string) => string, (waits: string) => string]> = [
  ['wait', (w) => `Wait for ${w}`, (w) => `The run goes on once ${w}'s draft no longer holds the files`],
  ['stack', (w) => `Stack on ${w}`, (w) => `The run goes on now, on ${w}'s branch`],
  ['fold', (w) => `Fold into ${w}`, (w) => `The run ends and its draft closes; its work goes into ${w}`],
];

async function choose(doc: ChatDoc, card: Card, waits: string, choice: Choice) {
  if (
    choice === 'fold' &&
    !(await confirmAction({
      title: `Fold ${card.cardId} into ${waits}?`,
      body: `The run of ${card.cardId} ends and its draft closes. Its branch stays, and its work goes into ${waits}.`,
      confirmLabel: 'Fold',
    }))
  )
    return;
  await rewriteCard(doc, card.id, (now) => withChoice(now.text, waits, choice));
}

export function OverlapChoices({ doc, card, waits, run }: { doc: ChatDoc; card: Card; waits: string; run: (work: Promise<unknown>) => void }) {
  const chosen = lineChoice(card.text, waits);
  return (
    <>
      {CHOICES.map(([choice, label, tip]) => (
        <button
          key={choice}
          type="button"
          className="btn btn-secondary sm"
          disabled={chosen === choice}
          title={chosen === choice ? 'Chosen' : tip(waits)}
          onClick={() => run(choose(doc, card, waits, choice))}
        >
          {label(waits)}
        </button>
      ))}
    </>
  );
}

export function OverlapWait({ doc, section, waits, projectId }: { doc: ChatDoc; section: string; waits: string; projectId: number | null | undefined }) {
  const me = useAppState((s) => s.me);
  const users = useAppState((s) => s.users);
  const [cards, setCards] = useState<Card[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    void boardCards(doc).then((found) => live && setCards(found), () => undefined);
    return () => {
      live = false;
    };
  }, [doc.version]);
  const card = cards.find((c) => c.id === section);
  if (!me || !card || card.failed) return null;
  const owners = choosers(card.owner, cards.find((c) => cardKey(c.cardId) === waits)?.owner, me.id);
  const run = (work: Promise<unknown>) => {
    setError('');
    work.catch((err: Error) => setError(err.message));
  };
  return (
    <>
      <p className={styles.muted}>{waitsFor(`${WAITS}${waits}`, chooserNames(owners, me, users))}</p>
      <div className="agents-draft-actions">
        {owners.includes(me.id) ? (
          <OverlapChoices doc={doc} card={card} waits={waits} run={run} />
        ) : (
          !!projectId && (
            <button type="button" className="btn btn-secondary" onClick={() => actions.setBoardOpen(projectId, section)}>
              Open {card.cardId} on the board
            </button>
          )
        )}
      </div>
      {error && (
        <p className={styles.muted} role="alert">
          {error}
        </p>
      )}
    </>
  );
}
