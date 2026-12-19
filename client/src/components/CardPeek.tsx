import { Fragment, type ReactNode } from 'react';
import { actions } from '../store';
import { Dialog } from '../ui/Dialog';
import { IconButton } from '../ui/IconButton';
import { Menu, MenuItem } from '../ui/Menu';
import { SegmentedControl, SegmentedControlItem } from '../ui/SegmentedControl';
import { DotsIcon, useNarrow } from './BoardParts';
import styles from './CardPeek.module.css';

export type PeekTool = { label: string; icon: ReactNode; onClick: () => void };

export function CardPeek({
  title,
  id,
  tools = [],
  onDelete,
  facts,
  onClose,
  run,
  isEditing,
  onEditing,
  editOff,
  children,
}: {
  title: string;
  id?: string;
  tools?: PeekTool[];
  onDelete?: () => void;
  facts?: Array<[string, ReactNode]>;
  onClose: () => void;
  run?: ReactNode;
  isEditing: boolean;
  onEditing?: (on: boolean) => void;
  editOff?: string;
  children: ReactNode;
}) {
  const phone = useNarrow();
  const copyId = (id: string) =>
    navigator.clipboard.writeText(id).then(
      () => actions.addToast({ conversationId: null, title: 'Copied', body: `${id} is on your clipboard.` }),
      () => actions.addToast({ conversationId: null, title: 'Not copied', body: 'This browser did not allow copying.' }),
    );
  return (
    <Dialog
      title={
        id ? (
          <button type="button" className={`${styles.label} ${styles.copy}`} title="Copy the card’s id" onClick={() => void copyId(id)}>
            {id}
          </button>
        ) : (
          <span className={styles.label}>{title}</span>
        )
      }
      onClose={onClose}
      width={1120}
      maxHeight="90dvh"
      flush
      phoneFullscreen={phone}
      className={styles.peek}
      headerEnd={
        <>
          {tools.map((tool) => (
            <IconButton key={tool.label} variant="ghost" size="sm" label={tool.label} icon={tool.icon} onClick={tool.onClick} />
          ))}
          {onDelete && (
            <Menu placement="below-end" renderTrigger={(trigger) => <IconButton {...trigger} variant="ghost" size="sm" label="More" icon={<DotsIcon />} />}>
              <MenuItem label="Delete card" destructive onClick={onDelete} />
            </Menu>
          )}
          {(tools.length > 0 || onDelete) && <span className="peek-sep" aria-hidden="true" />}
        </>
      }
    >
      {/* Each pane scrolls on its own, so the run's newest step and its question stay in view; on a phone the whole peek scrolls. */}
      <div className="peek-body">
        <article className="peek-card">
          <div className="peek-switch">
            {editOff && <span className="board-why">{editOff}</span>}
            <SegmentedControl
              label="Show the card as"
              size="sm"
              value={isEditing ? 'edit' : 'preview'}
              onChange={(v) => onEditing?.(v === 'edit')}
              disabled={!!editOff}
            >
              <SegmentedControlItem value="preview" label="Preview" />
              <SegmentedControlItem value="edit" label="Edit" />
            </SegmentedControl>
          </div>
          {id && !isEditing && <h2 className="peek-title">{title}</h2>}
          {facts && !isEditing && (
            <dl className="card-facts">
              {facts
                .filter(([, value]) => value)
                .map(([name, value]) => (
                  <Fragment key={name}>
                    <dt>{name}</dt>
                    <dd>{value}</dd>
                  </Fragment>
                ))}
            </dl>
          )}
          {children}
        </article>
        {run && (
          <aside className="peek-run" aria-label="The agent’s run">
            {run}
          </aside>
        )}
      </div>
    </Dialog>
  );
}
