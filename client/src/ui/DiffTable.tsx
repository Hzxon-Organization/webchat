import type { CodeRow } from '../diff';
import styles from './DiffTable.module.css';

const SIGN = { same: ' ', added: '+', removed: '-' };

export function DiffTable({ rows, className }: { rows: (CodeRow | null)[]; className?: string }) {
  return (
    <div className={`${styles.box}${className ? ` ${className}` : ''}`}>
      <table className={styles.diff}>
        <tbody>
          {rows.map((row, i) =>
            row ? (
              <tr key={i} className={styles[row.kind]}>
                <td>{row.line}</td>
                <td>{SIGN[row.kind]}</td>
                <td>{row.words ? row.words.map((w, j) => (w.kind === 'same' ? w.text : <mark key={j}>{w.text}</mark>)) : row.text}</td>
              </tr>
            ) : (
              <tr key={i}>
                <td>…</td>
              </tr>
            ),
          )}
        </tbody>
      </table>
    </div>
  );
}
