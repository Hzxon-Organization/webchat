import { useState, type FormEvent } from 'react';
import type { UserDTO } from '../../../shared/types';
import { unlock } from '../e2ee/account';
import { Field } from '../ui/Field';
import styles from './Auth.module.css';
import { LockIcon } from './icons';

/** Shown when the session is valid but this device does not hold the account's keys yet. */
export function UnlockScreen({
  me,
  onUnlocked,
  onSignOut,
}: {
  me: UserDTO;
  onUnlocked: () => void;
  onSignOut: () => void;
}) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (!password) {
      setError('Enter your password.');
      return;
    }
    setBusy(true);
    try {
      await unlock(me, password);
      onUnlocked();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.page}>
      <main className={styles.card}>
        <div className={styles.header}>
          <span className={styles.icon}>
            <LockIcon width={26} height={26} />
          </span>
          <div>
            <h1 className={styles.title}>Unlock your messages</h1>
            <p className={styles.lede}>
              Signed in as {me.displayName}. Enter your password to unlock end-to-end encrypted messages on this device.
            </p>
          </div>
        </div>
        <form className={styles.form} onSubmit={submit}>
          <input type="text" autoComplete="username" value={me.username} readOnly hidden />
          <Field
            type="password"
            label="Password"
            value={password}
            onChange={setPassword}
            autoComplete="current-password"
            autoFocus
          />
          {error && (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          )}
          <button type="submit" className={`btn btn-primary ${styles.wide}`} disabled={busy}>
            {busy ? 'Unlocking…' : 'Unlock'}
          </button>
          <button type="button" className={`btn btn-secondary ${styles.wide}`} onClick={onSignOut} disabled={busy}>
            Sign out
          </button>
        </form>
      </main>
    </div>
  );
}
