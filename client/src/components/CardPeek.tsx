import { Fragment, type ReactNode } from 'react';
import { actions } from '../store';
import { Dialog } from '../ui/Dialog';
import { IconButton } from '../ui/IconButton';
import { Menu, MenuItem } from '../ui/Menu';
import { SegmentedControl, SegmentedControlItem } from '../ui/SegmentedControl';
import { DotsIcon, useNarrow } from './BoardParts';
import styles from './CardPeek.module.css';

/** One of the card's own buttons in the peek's header, such as History. */
export type PeekTool = { label: string; icon: ReactNode; onClick: () => void };

/**
 * A board card opened over the board: the card, and beside it the user's own run of the card
 * while there is one (the card-run-in-peek decision, proposed in #259). At phone width the peek
 * fills the screen, the run goes under the card and the agent's question stays pinned at the foot.
 * Once a field was used, a backdrop click no longer closes it.
 *
 * A card that names its `id` reads as a page: the id, which copies it, and the tools in the header,
 * then its title, its facts as a list of names and values, and its text.
 */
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
  /** The card's id, such as R-12, which moves the title into the page. */
  id?: string;
  /** The card's own buttons, before Close. */
  tools?: PeekTool[];
  /** Deletes the card, behind ⋯; with none, the card cannot be deleted now. */
  onDelete?: () => void;
  /** What the card says about itself, each a name and its value; an empty value is left out. */
  facts?: Array<[string, ReactNode]>;
  onClose: () => void;
  /** The run's panel; with none, the card takes the peek's whole width. */
  run?: ReactNode;
  isEditing: boolean;
  onEditing?: (on: boolean) => void;
  /** Why the card cannot switch to its editor now, which disables the switch. */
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
