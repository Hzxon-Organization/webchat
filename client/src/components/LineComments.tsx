import { placeOf, type LineComment } from '../comments';
import { TextArea } from '../ui/TextArea';
import styles from './LineComments.module.css';

export type Comments = { list: LineComment[]; save: (next: LineComment[]) => void };

export function CommentField({ comment, list, save }: Comments & { comment: LineComment }) {
  return (
    <div className={styles.field}>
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
          e.currentTarget.closest('tr')?.previousElementSibling?.querySelector('button')?.focus();
          save(list.filter((c) => c !== comment));
        }}
      >
        Remove
      </button>
    </div>
  );
}

export function LostComments({ lost, cut, ...comments }: Comments & { lost: LineComment[]; cut?: boolean }) {
  return lost.map((comment, i) => (
    <div key={i} className={styles.lost}>
      <p>
        <strong>{placeOf(comment)}</strong>: {cut ? 'this line changed, is gone or is in a part that does not show here.' : 'this line changed or is gone.'} It was:
      </p>
      <code>{comment.text}</code>
      <CommentField comment={comment} {...comments} />
    </div>
  ));
}
