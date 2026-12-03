import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import type { UserDTO } from '../../shared/types';
import { ApiError } from './api';
import { sessionExpired, signOut, startChat } from './chat';
import { AuthScreen } from './components/AuthScreen';
import { UnlockScreen } from './components/UnlockScreen';
import styles from './components/Auth.module.css';

// The chats load only once the server knows the session, so a first visit downloads the sign-in screen
// alone; for a signed-in visit the download overlaps the decryption (D-181).
const loadChats = () => import('./ChatLayout');
const SignedIn = lazy(loadChats);

type Phase = 'loading' | 'signed-out' | 'locked' | 'signed-in' | 'error';

const loading = <p className={styles.centered}>Loading…</p>;

export function App() {
  const [phase, setPhase] = useState<Phase>('loading');
  const [error, setError] = useState('');
  const [lockedUser, setLockedUser] = useState<UserDTO | null>(null);

  const start = useCallback(() => {
    setPhase('loading');
    startChat(() => setPhase('signed-out'), () => void loadChats())
      .then((result) => {
        if (result.status === 'locked') {
          setLockedUser(result.me);
          setPhase('locked');
        } else if (result.status === 'ready') {
          setPhase('signed-in');
        }
      })
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 401) {
          // Shows the sign-in screen once the keys are gone from this device.
          void sessionExpired();
        } else {
          // A proxy's 502 or a dropped connection says nothing useful in its own words.
          const unreachable = err instanceof ApiError && (err.status === 0 || err.status >= 500);
          setError(unreachable ? 'WebChat cannot reach the server. Check your connection and try again.' : (err as Error).message);
          setPhase('error');
        }
      });
  }, []);

  useEffect(start, [start]);

  if (phase === 'loading') return loading;
  if (phase === 'signed-out') return <AuthScreen onSignedIn={start} />;
  if (phase === 'locked' && lockedUser) {
    return <UnlockScreen me={lockedUser} onUnlocked={start} onSignOut={() => void signOut().then(() => setPhase('signed-out'))} />;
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
  return (
    <Suspense fallback={loading}>
      <SignedIn />
    </Suspense>
  );
}
