import { useEffect, useState } from 'react';
import { safetyCode } from '../../../shared/e2ee';
import type { UserDTO } from '../../../shared/types';
import { verifyKeys } from '../chat';
import { keyring, type ChatConversation } from '../e2ee/keyring';
import { actions, useAppState } from '../store';
import { Banner } from '../ui/Banner';
import { Dialog } from './Dialog';
import { ShieldIcon } from './icons';
import styles from './SecurityCodeDialog.module.css';

const VerifiedBadge = () => (
  <span className="verified-badge">
    <ShieldIcon width={16} height={16} /> Verified
  </span>
);

interface CodeRow {
  userId: number;
  name: string;
  code: string[] | null;
  /**
   * The person as the code was computed. Mark as verified pins these keys, not newer ones that a
   * check-in brought before the code shown caught up (D-018).
   */
  user: UserDTO;
}

/**
 * Shows the security code the user shares with each member. If both people see the same code,
 * nobody swapped their keys, so nobody in between can read the chat.
 */
export function SecurityCodeDialog({ conversation, onClose }: { conversation: ChatConversation; onClose: () => void }) {
  const me = useAppState((s) => s.me);
  const users = useAppState((s) => s.users);
  const warnings = useAppState((s) => s.keyWarnings);
  const verified = useAppState((s) => s.verified);
  const [rows, setRows] = useState<CodeRow[]>([]);

  useEffect(() => {
    if (!me) return;
    let cancelled = false;
    const others = conversation.members.filter((m) => m.userId !== me.id).map((m) => users[m.userId]);
    void Promise.all(
      others.map(async (user): Promise<CodeRow | null> => {
        if (!user) return null;
        const code = user.keys
          ? await safetyCode({ id: me.id, keys: keyring.myKeys() }, { id: user.id, keys: user.keys })
          : null;
        return { userId: user.id, name: user.displayName, code, user };
      }),
    ).then((list) => {
      if (!cancelled) setRows(list.filter((row): row is CodeRow => row !== null));
    });
    return () => {
      cancelled = true;
    };
  }, [conversation, me, users]);

  const verify = (row: CodeRow) => {
    void verifyKeys(row.user).then(() => actions.addToast({ conversationId: null, title: `Marked ${row.name} as verified`, body: 'This device trusts the code you compared.' }));
  };
  // A direct chat has one code, so the dialog names the person and its footer verifies them.
  const single = rows.length === 1 ? rows[0] : null;

  return (
    <Dialog
      title={single ? `Security code with ${single.name}` : 'Security codes'}
      onClose={onClose}
      footer={
        single?.code && (
          <>
            {verified[single.userId] && <VerifiedBadge />}
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Close
            </button>
            {!verified[single.userId] && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  verify(single);
                  onClose();
                }}
              >
                Mark as verified
              </button>
            )}
          </>
        )
      }
    >
      <p className={styles.text}>
        {single
          ? `Compare this code with the one on ${single.name.split(' ')[0]}’s phone, in person or on a call. If they match, nobody is reading in between.`
          : 'Compare the code with each person, in person or on a call. If they match, nobody is reading in between.'}
      </p>
      {rows.map((row) => (
        <section key={row.userId} className={styles.row}>
          {!single && (
            <div className={styles.head}>
              <h3 className={styles.name}>{row.name}</h3>
              {verified[row.userId] ? (
                <VerifiedBadge />
              ) : (
                row.code && (
                  <button type="button" className="btn btn-secondary sm" onClick={() => verify(row)}>
                    Mark as verified
                  </button>
                )
              )}
            </div>
          )}
          {row.code ? (
            <p className="security-code-digits" aria-label={`Security code with ${row.name}`}>
              {row.code.map((group, i) => (
                <span key={i}>{group}</span>
              ))}
            </p>
          ) : (
            <p className={`${styles.text} ${styles.missing}`}>{row.name} has not set up encryption yet.</p>
          )}
          {warnings[row.userId] && (
            <Banner
              status="warning"
              title={`${row.name}’s security code changed since this device first saw it.`}
              description="If you did not expect this, compare the code with them before you mark them as verified."
            />
          )}
        </section>
      ))}
    </Dialog>
  );
}
