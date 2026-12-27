import { placeOf, written, type LineComment } from '../comments';
import { TextArea } from '../ui/TextArea';
import styles from './LineComments.module.css';

export type Comments = { list: LineComment[]; save: (next: LineComment[]) => void };

const rowButton = (field: Element) => field.closest('tr')?.previousElementSibling?.querySelector('button');

export function CommentField({ comment, list, save }: Comments & { comment: LineComment }) {
  return (
    <div
      className={styles.field}
      onKeyDown={(e) => {
        const row = rowButton(e.currentTarget);
        if (e.key !== 'Escape' || !row) return;
        e.preventDefault();
        e.stopPropagation();
        row.focus();
        save(written(list));
      }}
    >
      <TextArea
        label={`Comment on ${placeOf(comment)}`}
        isLabelHidden
        placeholder="Say what to change here"
        rows={2}
        autoFocus={!comment.note}
        value={comment.note}
        onChange={(note) => save(list.map((c) => (c === comment ? { ...c, note } : c)))}
      />
      <button
        type="button"
        className="btn btn-secondary sm"
        onClick={(e) => {
          rowButton(e.currentTarget)?.focus();
          save(list.filter((c) => c !== comment));
        }}
      >
        Remove
      </button>
    </div>
  );
}

export function LostComments({ lost, unread, ...comments }: Comments & { lost: LineComment[]; unread?: boolean }) {
  return lost.map((comment, i) => (
    <div key={i} className={styles.lost}>
      <p>
        <strong>{placeOf(comment)}</strong>: {comment.stale ? 'this line changed or is gone.' : unread ? 'this line could not be checked.' : 'this line changed, is gone or is in a part that does not show here.'} It was:
      </p>
      <code>{comment.text}</code>
      <CommentField comment={comment} {...comments} />
    </div>
  ));
}
