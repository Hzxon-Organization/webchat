// The card a session runs, beside its timeline in the Coding agents pane (R-104): the mirror of the
// card's peek, which shows the run beside the card (D-127), so its owner rereads the card without
// leaving the session. It only reads: the card changes on the board.
import { useEffect, useState } from 'react';
import { CHECKED, withReviews, type Card } from '../../../shared/board';
import { boardCards } from '../docs';
import { useAppState } from '../store';
import { Markdown } from './Markdown';
import styles from './Agents.module.css';

export function SessionCard({ docId, section }: { docId: string; section: string }) {
  const doc = useAppState((s) => s.docs[docId]);
  // Undefined while it loads, null once the board no longer holds it.
  const [card, setCard] = useState<Card | null>();
  // The card as it is now, again whenever its doc changes.
  useEffect(() => {
    let live = true;
    const set = (cards: Card[]) => live && setCard(cards.find((c) => c.id === section) ?? null);
    if (doc) void boardCards(doc).then(set, () => set([]));
    else set([]);
    return () => {
      live = false;
    };
  }, [doc?.version, section]);

  if (!card || card.failed)
    return (
      <div className={styles.details}>
        <p className={styles.muted}>{card ? 'This card could not be decrypted.' : card === null ? 'This card is no longer on the board.' : 'Loading the card…'}</p>
      </div>
    );
  // Its review and Checked lines are the board's to show.
  const body = withReviews(card.body, []).replace(CHECKED, '').trim();
  return (
    <div className={styles.details}>
      <CardView card={card} body={body} />
    </div>
  );
}

/** A card as the board shows it: beside its run here, and in its run's brief with `urls` (D-105). */
export function CardView({ card, body, urls }: { card: Card; body: string; urls?: boolean }) {
  return (
    <>
      <div className={styles.stack1}>
        <p className={styles.muted}>{card.cardId}</p>
        <p className={styles.strong}>{card.title || 'Untitled'}</p>
        <p className={styles.muted}>{card.status}</p>
      </div>
      {body && (
        <div className={styles.cardText}>
          <Markdown text={body} urls={urls} />
        </div>
      )}
    </>
  );
}
