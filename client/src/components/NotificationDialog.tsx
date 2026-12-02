import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { BarkDTO } from '../../../shared/types';
import { sound } from '../alerts';
import { api } from '../api';
import { refreshPushState } from '../chat';
import { desktopApp, disablePushHere, enableNotifications } from '../push';
import { actions, useAppState } from '../store';
import { Dialog } from './Dialog';
import { Banner } from '../ui/Banner';
import { CodeBlock } from '../ui/CodeBlock';
import { List, ListItem } from '../ui/List';
import { MetadataList, MetadataListItem } from '../ui/MetadataList';
import { StatusDot } from '../ui/StatusDot';
import { Switch } from '../ui/Switch';
import styles from './Dialogs.module.css';

const BARK_APP_STORE = 'https://apps.apple.com/app/id1403753865';

/** A value to type into another app, with a button that copies it. */
export function CopyRow({ value, onCopied }: { value: string; onCopied: (note: string) => void }) {
  return (
    <CodeBlock
      code={value}
      onCopy={() => onCopied('Copied.')}
      onCopyError={() => onCopied('Select the text, then copy it.')}
    />
  );
}

/** A setting's state, with a dot that says whether it is fine. */
function State({ ok, children }: { ok?: boolean; children: ReactNode }) {
  return (
    <span className={styles.state}>
      {ok !== undefined && <StatusDot variant={ok ? 'success' : 'warning'} label={ok ? 'Fine' : 'Needs attention'} />}
      <span>{children}</span>
    </span>
  );
}

export function NotificationDialog({ onClose }: { onClose: () => void }) {
  const push = useAppState((s) => s.push);
  const soundOn = useSyncExternalStore(sound.subscribe, sound.enabled);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  // Undefined while loading; null when the server could not say, which hides the section.
  const [bark, setBark] = useState<BarkDTO | null | undefined>(undefined);

  // The sidebar's banner reads the store, so every answer goes there too (K-1).
  const gotBark = (state: BarkDTO) => {
    setBark(state);
    actions.setBark(state);
  };

  useEffect(() => {
    let current = true;
    api
      .bark()
      .then((state) => current && gotBark(state))
      .catch(() => current && setBark(null));
    return () => {
      current = false;
    };
  }, []);

  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    setNote('');
    try {
      await work();
    } catch (err) {
      setNote((err as Error).message);
    } finally {
      await refreshPushState();
      setBusy(false);
    }
  }

  const barkAct = (work: () => Promise<BarkDTO>) => act(async () => gotBark(await work()));

  const permissionText = {
    granted: 'Allowed',
    denied: 'Blocked',
    default: 'Not asked yet',
    unsupported: 'Not supported in this browser',
  }[push?.permission ?? 'default'];

  const phones = bark?.link?.devices.length ?? 0;
  const canTest = Boolean(push?.subscribed) || phones > 0;

  return (
    <Dialog title="Notifications" onClose={onClose}>
      <p className={styles.note}>
        {desktopApp
          ? 'New messages show up as notifications while WebChat runs. On a Mac that includes when its window is closed, until you quit WebChat.'
          : 'New messages show up instantly while this tab is open. With push turned on, they also reach this device when the tab or browser window is closed.'}
      </p>

      <MetadataList>
        <MetadataListItem label={desktopApp ? 'Permission' : 'Browser permission'}>
          <State ok={push?.permission === 'granted'}>{permissionText}</State>
        </MetadataListItem>
        {!desktopApp && (
          <MetadataListItem label="Push on this device">
            <State ok={!!push?.subscribed}>
              {push?.subscribed ? 'On' : push?.pushSupported ? 'Off' : 'Not available'}
            </State>
          </MetadataListItem>
        )}
      </MetadataList>

      {push?.needsInstall && (
        <Banner
          status="warning"
          title="On iPhone and iPad, push works only from the Home Screen app."
          description="In Safari, tap Share, then “Add to Home Screen”, and open WebChat from there. Before iOS 16.4, use Bark below instead."
        />
      )}
      {push?.permission === 'denied' && (
        <Banner
          status="warning"
          title="This browser blocked notifications for this site."
          description="Click the icon left of the address bar, set Notifications to Allow, then reload the page."
        />
      )}

      <div className={styles.actions}>
        {/* Without Web Push the permission still lets the open page notify, so the button asks for it.
            Once it is allowed there, as in the desktop app, nothing is left to turn on. */}
        {(push?.permission === 'default' || (push?.permission === 'granted' && push.pushSupported)) && !push.subscribed && (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void act(enableNotifications)}>
            Turn on notifications
          </button>
        )}
        {canTest && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() =>
              void act(async () => {
                const { sent, failed } = await api.testPush();
                setNote(
                  sent > 0
                    ? `Test sent to ${sent} device${sent === 1 ? '' : 's'}${failed ? ` (${failed} failed)` : ''}.`
                    : 'No device accepted the test. Try turning push off and on again.',
                );
              })
            }
          >
            Send a test notification
          </button>
        )}
        {push?.subscribed && (
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void act(disablePushHere)}>
            Turn off on this device
          </button>
        )}
      </div>
      {note && <p className={styles.strong}>{note}</p>}

      {/* Bark matters only where Web Push cannot work: iOS before 16.4. */}
      {push?.oldIos && bark !== null && (
        <section className={styles.section}>
          <hr className={styles.divider} />
          <h3 className={styles.heading}>iPhone without push: the Bark app</h3>
          {bark === undefined ? (
            <p className={styles.note}>Checking…</p>
          ) : !bark.configured ? (
            <p className={styles.note}>
              Alerts through the Bark app are not set up on this server. Ask the person who runs it.
            </p>
          ) : !bark.link ? (
            <>
              <p className={styles.note}>
                An iPhone before iOS 16.4 cannot get Web Push. Install the free Bark app and link it here: alerts then
                reach it through Apple with the chat and sender names, never the message text.
              </p>
              <div className={styles.actions}>
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void barkAct(api.linkBark)}>
                  Link Bark
                </button>
              </div>
            </>
          ) : (
            <>
              <List listStyle="decimal" isFlush>
                <ListItem
                  label={
                    <>
                      Install{' '}
                      <a className={styles.link} href={BARK_APP_STORE} target="_blank" rel="noopener noreferrer">
                        Bark
                      </a>{' '}
                      from the App Store.
                    </>
                  }
                />
                <ListItem
                  label="In Bark, open the server list and add this server URL:"
                  description={<CopyRow value={bark.link.serverUrl} onCopied={setNote} />}
                />
                <ListItem label="Optional: turn on encryption below, then in Bark open Push Encryption, choose AES256 and GCM, and type the key. Apple then sees nothing of the alert." />
              </List>
              <MetadataList>
                <MetadataListItem label="Phones linked">
                  <State ok={phones > 0}>{phones > 0 ? phones : 'None yet'}</State>
                </MetadataListItem>
                <MetadataListItem label="Encryption">
                  <State ok={bark.link.cipherKey ? true : undefined}>{bark.link.cipherKey ? 'On' : 'Off'}</State>
                </MetadataListItem>
              </MetadataList>
              {bark.link.cipherKey && <CopyRow value={bark.link.cipherKey} onCopied={setNote} />}
              <div className={styles.actions}>
                {phones === 0 && (
                  <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void barkAct(api.bark)}>
                    Check again
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={() => void barkAct(() => api.setBarkEncryption(!bark.link?.cipherKey))}
                >
                  {bark.link.cipherKey ? 'Turn encryption off' : 'Turn encryption on'}
                </button>
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => void barkAct(api.unlinkBark)}>
                  Unlink Bark
                </button>
              </div>
            </>
          )}
        </section>
      )}

      <hr className={styles.divider} />
      <Switch
        label="Message sounds"
        description="Urgent messages always ring, even with this off."
        value={soundOn}
        onChange={(checked) => sound.setEnabled(checked)}
      />
    </Dialog>
  );
}
