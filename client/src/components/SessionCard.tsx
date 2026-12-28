import { useEffect, useState } from 'react';
import { CHECKED, withReviews, type Card } from '../../../shared/board';
import { boardCards } from '../docs';
import { docOf, useAppState } from '../store';
import { Markdown } from './Markdown';
import styles from './Agents.module.css';

export function SessionCard({ docId, section, onOpen }: { docId: string; section: string; onOpen: () => void }) {
  const doc = useAppState((s) => docOf(s, docId));
  const [card, setCard] = useState<Card | null>();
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
  const body = withReviews(card.body, []).replace(CHECKED, '').trim();
  return (
    <div className={styles.details}>
      <div className={styles.stack2}>
        <CardView card={card} body={body} />
        <button type="button" className="btn btn-secondary" onClick={onOpen}>
          Open on the board
        </button>
      </div>
    </div>
  );
}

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
