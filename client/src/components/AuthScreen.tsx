import { useState, type FormEvent } from 'react';
import { register, signIn } from '../e2ee/account';
import { Field } from '../ui/Field';
import styles from './Auth.module.css';

// No Astryx here: a first visit loads this screen alone, and Astryx only after sign-in (D-181).
export function AuthScreen({ onSignedIn }: { onSignedIn: () => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState(() => new URLSearchParams(location.search).get('invite') ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    // A blank field would count as a failed sign-in, and the server never sees the password, so
    // the page checks before a request.
    const fields = mode === 'login' ? [username, password] : [username, displayName, password, inviteCode];
    if (fields.some((value) => !value.trim())) {
      setError('Fill in every field.');
      return;
    }
    if (mode === 'register' && password.length < 8) {
      setError('Use a password of at least 8 characters.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'login') await signIn(username, password);
      else await register({ username, displayName, password, inviteCode });
      onSignedIn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const tab = (value: typeof mode, label: string) => (
    <button
      type="button"
      role="tab"
      id={`auth-tab-${value}`}
      aria-selected={mode === value}
      aria-controls="auth-form"
      className={styles.tab}
      onClick={() => setMode(value)}
    >
      {label}
    </button>
  );

  return (
    <div className={styles.page}>
      <main className={styles.card}>
        <div className={styles.header}>
          <img src="/favicon.svg" alt="" width="48" height="48" />
          <div>
            <h1 className={styles.title}>WebChat</h1>
            <p className={styles.lede}>Chats, project channels and a board for your group projects.</p>
          </div>
        </div>

        <div role="tablist" className={styles.tabs}>
          {tab('login', 'Sign in')}
          {tab('register', 'Create account')}
        </div>

        {/* The panel is a div: axe forbids role="tabpanel" on a form. */}
        <div role="tabpanel" id="auth-form" aria-labelledby={`auth-tab-${mode}`}>
          <form className={styles.form} onSubmit={submit}>
            <Field autoFocus label="Username" value={username} onChange={setUsername} autoComplete="username" autoCapitalize="none" />
            {mode === 'register' && <Field label="Your name" value={displayName} onChange={setDisplayName} />}
            <Field
              type="password"
              label="Password"
              value={password}
              onChange={setPassword}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              description={
                mode === 'register'
                  ? 'Your password also locks your encrypted messages. If you forget it, your message history cannot be recovered.'
                  : undefined
              }
            />
            {mode === 'register' && (
              <Field
                label="Invite code"
                value={inviteCode}
                onChange={setInviteCode}
                autoCapitalize="none"
                description="Ask the person who runs this server."
              />
            )}
            {error && (
              <p role="alert" className={styles.error}>
                {error}
              </p>
            )}
            <button type="submit" className={`btn btn-primary ${styles.wide}`} disabled={busy}>
              {busy ? 'Securing your keys…' : mode === 'login' ? 'Sign in' : 'Create account'}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
