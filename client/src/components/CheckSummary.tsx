// A check as its reader needs it: the verdict in words first, then what the check read, folded and
// grouped by source. A Checked line from before the groups shows as the agent wrote it.
import { readSources } from '../../../shared/board';
import type { CheckVerdict } from '../../../shared/types';
import { Collapsible } from '../ui/Collapsible';
import { MetadataList, MetadataListItem } from '../ui/MetadataList';
import styles from './CheckSummary.module.css';

export function CheckSummary({ verdict, read }: { verdict?: CheckVerdict; read?: string }) {
  const groups = read ? readSources(read) : undefined;
  return (
    <>
      {verdict === 'clear' && (
        <p className={styles.clear}>Clear: nothing on the board, in the code or in open pull requests repeats this or goes against it.</p>
      )}
      {read && (
        <div className={styles.read}>
          <Collapsible trigger="What the check read">
            {groups ? (
              <MetadataList>
                {groups.map((g) => (
                  <MetadataListItem key={g.label} label={g.label}>
                    {g.items.join(', ')}
                  </MetadataListItem>
                ))}
              </MetadataList>
            ) : (
              <p>{read}</p>
            )}
          </Collapsible>
        </div>
      )}
    </>
  );
}
