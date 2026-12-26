import { useCallback, useEffect, useState } from 'react';
import type { UserDTO } from '../../shared/types';
import { api, ApiError, loadChatCode, tabUserGone } from './api';
import { AuthScreen } from './components/AuthScreen';
import { UnlockScreen } from './components/UnlockScreen';
import styles from './components/Auth.module.css';
import { keystore } from './e2ee/keystore';
import { lazily } from './lazily';
import { disablePushHere } from './push';

const loading = <p className={styles.centered}>Loading…</p>;
const SignedIn = lazily(() => import('./ChatLayout').then((m) => m.default), loading);

async function begin(signedOut: () => void) {
  if (tabUserGone()) return location.reload();
  if (!(await keystore.getIdentity().catch(() => undefined)) && (await api.signedOut())) {
    void disablePushHere();
    signedOut();
    return;
  }
  const { sessionExpired, startChat } = await loadChatCode();
  try {
    return await startChat(signedOut, () => void SignedIn.load());
  } catch (err) {
    if (!(err instanceof ApiError && err.status === 401)) throw err;
    await sessionExpired();
  }
}

type Phase = 'loading' | 'signed-out' | 'locked' | 'signed-in' | 'error';

export function App() {
  const [phase, setPhase] = useState<Phase>('loading');
  const [error, setError] = useState('');
  const [lockedUser, setLockedUser] = useState<UserDTO | null>(null);

  const start = useCallback(() => {
    setPhase('loading');
    begin(() => setPhase('signed-out'))
      .then((result) => {
        if (result?.status === 'locked') {
          setLockedUser(result.me);
          setPhase('locked');
        } else if (result?.status === 'ready') {
          setPhase('signed-in');
        }
      })
      .catch((err: unknown) => {
        const unreachable = err instanceof ApiError && (err.status === 0 || err.status >= 500);
        setError(unreachable ? 'WebChat cannot reach the server. Check your connection and try again.' : (err as Error).message);
        setPhase('error');
      });
  }, []);

  useEffect(start, [start]);

  if (phase === 'loading') return loading;
  if (phase === 'signed-out') return <AuthScreen onSignedIn={start} />;
  if (phase === 'locked' && lockedUser) {
    const leave = () => void loadChatCode().then((chat) => chat.signOut());
    return <UnlockScreen me={lockedUser} onUnlocked={start} onSignOut={leave} />;
  }
  if (phase === 'error') {
    return (
      <div className={styles.centered}>
        <div>
          <p>{error}</p>
          <button type="button" className="btn btn-primary" onClick={start}>
            Try again
          </button>
        </div>
      </div>
    );
  }
  return <SignedIn />;
}
