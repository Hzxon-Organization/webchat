import { IconButton } from '../ui/IconButton';
import { BackIcon, PanelLeftIcon } from './icons';
import { goInTab, TabStrip, useCanGo } from './Tabs';
import styles from './TitleBar.module.css';

/**
 * The desktop app's bar of tabs (R-113). On macOS it is the window's title bar, whose traffic lights
 * sit over its left end, and it drags the window; its buttons do not. Elsewhere it is the page's first
 * row, under the system's bar.
 */
export function TitleBar({ mac, onToggleSide }: { mac: boolean; onToggleSide: () => void }) {
  const can = useCanGo();
  return (
    <header className={`${styles.bar} ${mac ? styles.mac : ''}`}>
      <IconButton variant="ghost" size="sm" icon={<PanelLeftIcon width={16} height={16} />} label="Toggle sidebar" onClick={onToggleSide} />
      <IconButton variant="ghost" size="sm" icon={<BackIcon />} label="Back" disabled={!can.back} onClick={() => goInTab(-1)} />
      <IconButton variant="ghost" size="sm" icon={<BackIcon className={styles.forward} />} label="Forward" disabled={!can.forward} onClick={() => goInTab(1)} />
      <TabStrip />
    </header>
  );
}
