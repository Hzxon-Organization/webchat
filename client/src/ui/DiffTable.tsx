import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { useDrawn } from '../components/RichText';
import type { CodeRow, DiffItem } from '../diff';
import {
  MAX_CODE_LENGTH,
  codeWeight,
  highlightTokensSync,
  isHighlightLoaded,
  languageFromFile,
  loadHighlight,
  type HighlightToken,
} from '../highlight';
import styles from './DiffTable.module.css';

const SIGN = { same: ' ', added: '+', removed: '-' };

function renderTokens(tokens: HighlightToken[]): ReactNode[] {
  return tokens.map((t, i) => (t.className ? <span key={i} className={t.className}>{t.text}</span> : t.text));
}

function renderTokensWithWords(tokens: HighlightToken[], words: DiffItem[]): ReactNode[] {
  const out: ReactNode[] = [];
  let ti = 0;
  let toff = 0;
  for (let wi = 0; wi < words.length; wi++) {
    const word = words[wi]!;
    let rem = word.text.length;
    const parts: ReactNode[] = [];
    let partKey = 0;
    while (rem > 0 && ti < tokens.length) {
      const tok = tokens[ti]!;
      const avail = tok.text.length - toff;
      const take = Math.min(rem, avail);
      const slice = tok.text.slice(toff, toff + take);
      parts.push(tok.className ? <span key={partKey++} className={tok.className}>{slice}</span> : slice);
      toff += take;
      rem -= take;
      if (toff >= tok.text.length) {
        ti++;
        toff = 0;
      }
    }
    if (word.kind === 'same') out.push(<Fragment key={wi}>{parts}</Fragment>);
    else out.push(<mark key={wi}>{parts}</mark>);
  }
  return out;
}

function renderRowContent(row: CodeRow, tokens: HighlightToken[] | null | undefined): ReactNode {
  if (tokens) {
    if (!row.words) return renderTokens(tokens);
    const totalLen = tokens.reduce((n, t) => n + t.text.length, 0);
    if (totalLen === row.text.length) return renderTokensWithWords(tokens, row.words);
  }
  return row.words ? row.words.map((w, j) => (w.kind === 'same' ? w.text : <mark key={j}>{w.text}</mark>)) : row.text;
}

export function DiffTable({ rows, file, className }: { rows: (CodeRow | null)[]; file?: string; className?: string }) {
  const text = rows.map((row) => row?.text).join('\n');
  const langs = rows.map((row) => (row && (row.line !== undefined || row.kind !== 'same') ? languageFromFile(row.file ?? file) : null));
  const weight = codeWeight(text);
  const canHighlight = weight <= MAX_CODE_LENGTH && langs.some(Boolean);
  const [, setReady] = useState(isHighlightLoaded);
  useEffect(() => {
    if (!canHighlight || isHighlightLoaded()) return;
    let live = true;
    void loadHighlight().then(() => live && setReady(true));
    return () => {
      live = false;
    };
  }, [canHighlight]);
  const tokens = useDrawn(canHighlight && isHighlightLoaded(), `${langs.join()}\n${text}`, weight, () =>
    langs.map((lang, i) => (lang ? highlightTokensSync(rows[i]!.text, lang) : null)),
  );

  return (
    <div className={`${styles.box}${className ? ` ${className}` : ''}`}>
      <table className={styles.diff}>
        <tbody>
          {rows.map((row, i) => {
            if (!row) {
              return (
                <tr key={i}>
                  <td>…</td>
                </tr>
              );
            }
            return (
              <tr key={i} className={styles[row.kind]}>
                <td>{row.line}</td>
                <td>{SIGN[row.kind]}</td>
                <td>{renderRowContent(row, tokens?.[i])}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
