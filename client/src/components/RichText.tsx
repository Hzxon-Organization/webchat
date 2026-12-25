import { Fragment, useEffect, useState } from 'react';
import { MAX_CODE_LENGTH, highlightCodeSync, isHighlightLoaded, loadHighlight, resolveLanguage } from '../highlight';
import { MAX_MATH_LENGTH, isMathLoaded, loadMath, renderMathSync } from '../math';

export interface Room {
  left: number;
}

function inRoom(room: Room | undefined, source: string, draw: () => string | null) {
  if (!room) return draw();
  if (room.left <= 0) return null;
  const html = draw();
  room.left -= Math.max(source.length / 4, (html ?? '').split('</').length);
  return html;
}

export function HighlightedCode({ code, lang, className, room }: { code: string; lang: string; className?: string; room?: Room }) {
  const resolved = resolveLanguage(lang);
  const canHighlight = Boolean(resolved) && code.length <= MAX_CODE_LENGTH;
  const [, setReady] = useState(isHighlightLoaded);
  useEffect(() => {
    if (!canHighlight || isHighlightLoaded()) return;
    let live = true;
    void loadHighlight().then(() => live && setReady(true));
    return () => {
      live = false;
    };
  }, [canHighlight]);

  const html = canHighlight && isHighlightLoaded() ? inRoom(room, code, () => highlightCodeSync(code, resolved!)) : null;
  if (html !== null) return <code className={className} dangerouslySetInnerHTML={{ __html: html }} />;
  return <code className={className}>{code}</code>;
}

export function MathFormula({
  tex,
  raw,
  display,
  inlineWrapper = false,
  room,
}: {
  tex: string;
  raw: string;
  display: boolean;
  inlineWrapper?: boolean;
  room?: Room;
}) {
  const canRender = tex.trim().length > 0 && tex.length <= MAX_MATH_LENGTH;
  const [, setReady] = useState(isMathLoaded);
  useEffect(() => {
    if (!canRender || isMathLoaded()) return;
    let live = true;
    void loadMath().then(() => live && setReady(true));
    return () => {
      live = false;
    };
  }, [canRender]);

  const html = canRender && isMathLoaded() ? inRoom(room, tex, () => renderMathSync(tex, display)) : null;
  if (html !== null) {
    if (display) {
      return inlineWrapper ? (
        <span className="math-block" dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <div className="math-block" dangerouslySetInnerHTML={{ __html: html }} />
      );
    }
    return <span className="math-inline" dangerouslySetInnerHTML={{ __html: html }} />;
  }
  if (display && !inlineWrapper) {
    return (
      <p>
        {raw.split('\n').map((line, i) => (
          <Fragment key={i}>
            {i > 0 && <br />}
            {line}
          </Fragment>
        ))}
      </p>
    );
  }
  return <>{raw}</>;
}
