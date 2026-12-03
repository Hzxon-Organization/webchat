import { useState, type FormEvent } from 'react';
import { register, signIn } from '../e2ee/account';
import { Field } from '../ui/Field';
import styles from './Auth.module.css';
import { Face, LaneIcon, PullNumber } from './BoardParts';
import { LockIcon } from './icons';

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

  const switchTo = (next: typeof mode) => {
    setMode(next);
    setError('');
  };

  return (
    <div className={styles.split}>
      <aside className={styles.pane}>
        <div className={styles.wordmark}>
          <img src="/favicon.svg" alt="" width="32" height="32" />
          WebChat
        </div>
        <AgentScene />
        <div className={styles.pitch}>
          <h2>Chats, team channels and a board for your group projects.</h2>
          <p>Connect a coding agent, and it runs a card for you while your team keeps talking.</p>
          <p className={styles.promise}>
            <LockIcon width={14} height={14} />
            Messages are encrypted on your device. Only the people in a chat can read them.
          </p>
        </div>
      </aside>
      <main className={styles.side}>
        {/* Keyed by mode, so the Username field takes the focus again after a switch. */}
        <form key={mode} className={styles.form} onSubmit={submit}>
          <h1>{mode === 'login' ? 'Sign in' : 'Create account'}</h1>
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
          <p className={styles.switch}>
            {mode === 'login' ? 'New here? ' : 'Have an account? '}
            <button type="button" onClick={() => switchTo(mode === 'login' ? 'register' : 'login')}>
              {mode === 'login' ? 'Create an account' : 'Sign in'}
            </button>
          </p>
        </form>
      </main>
    </div>
  );
}

const rina = { name: 'Rina', seed: 0 };

/** A message as the chat draws it, in the chat's own classes. */
const Bubble = ({ mine, text, time }: { mine?: boolean; text: string; time: string }) => (
  <div className={`bubble-row ${mine ? 'mine' : 'theirs'} first`}>
    <div className="bubble-line">
      <div className="bubble">
        <span className="bubble-text">{text}</span>
        <span className="bubble-meta">{time}</span>
      </div>
    </div>
  </div>
);

/** The agent's reply, with "Thinking" in its place until it arrives. */
const Reply = ({ order, text, time }: { order: string; text: string; time: string }) => (
  <div className={`${styles.slot} ${order}`}>
    <span className={styles.thinking}>
      Thinking
      <i />
      <i />
      <i />
    </span>
    <Bubble text={text} time={time} />
  </div>
);

/** A coding agent runs a card: the card crosses the board while the agent's chat says why. Decoration only. */
function AgentScene() {
  return (
    <div className={styles.scene} aria-hidden="true">
      <div className={styles.window}>
        <div className={styles.bar}>
          <strong>Capstone team</strong>
          <span>Board</span>
        </div>
        <div className={styles.lanes}>
          <div className="board-lane">
            <div className="board-lane-head">
              <LaneIcon kind="ready" />
              Ready
            </div>
            <div className="board-lane-cards">
              <div className={`board-card ${styles.sceneCard} ${styles.other}`}>
                <span className="board-card-open">
                  <small>R-15</small>
                  <strong>Book the room for Friday</strong>
                </span>
              </div>
            </div>
          </div>
          <div className="board-lane">
            <div className="board-lane-head">
              <LaneIcon kind="running" />
              Running
            </div>
          </div>
          <div className="board-lane">
            <div className="board-lane-head">
              <LaneIcon kind="review" />
              In review
            </div>
          </div>
          <div className={`board-card ${styles.sceneCard} ${styles.mover}`}>
            <span className="board-card-open">
              <small>R-14</small>
              <strong>Write the demo script</strong>
            </span>
            <span className="board-card-foot">
              <span className={styles.owner}>
                <span className={`board-no-owner ${styles.unowned}`} />
                <span className={styles.face}>
                  <Face person={rina} />
                </span>
              </span>
              <span className={styles.pull}>
                <PullNumber pull={{ number: 42, state: 'draft' }} />
              </span>
            </span>
          </div>
        </div>
      </div>
      <div className={styles.window}>
        <div className={styles.bar}>
          <strong>Rina's agent</strong>
          <span>capstone</span>
        </div>
        <div className={styles.thread}>
          <div className={styles.ask}>
            <Bubble mine text="Run R-14: write the demo script from the outline in #slides." time="14:06" />
          </div>
          <Reply order={styles.first} text="Read the outline. Writing three scenes, about four minutes." time="14:06" />
          <Reply order={styles.second} text="Opened a draft for your review: capstone#42." time="14:09" />
        </div>
      </div>
    </div>
  );
}
