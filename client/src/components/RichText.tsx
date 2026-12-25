import { Fragment, useEffect, useMemo, useState } from 'react';
import { MAX_CODE_LENGTH, codeWeight, highlightCodeSync, isHighlightLoaded, loadHighlight, resolveLanguage } from '../highlight';
import { MAX_MATH_LENGTH, isMathLoaded, loadMath, renderMathSync } from '../math';

export interface Room {
  left: number;
  strict?: boolean;
}

const TASK = 10_000;
const EACH = 20;
const FIRST = 2_000;
const met = new Set<string>();
const waiting = new Set<{ weight: number; draw: () => void }>();
let spent = 0;

function take(weight: number) {
  if (spent > 0 && spent + weight > TASK) {
    spent = TASK;
    return false;
  }
  if (spent === 0) setTimeout(nextTask);
  spent += weight + EACH;
  return true;
}

function nextTask() {
  spent = 0;
  for (const turn of waiting) {
    if (!take(turn.weight)) return;
    waiting.delete(turn);
    turn.draw();
  }
}

export function useDrawn<T>(can: boolean, source: string, weight: number, draw: () => T, room?: Room): T | null {
  const [, redraw] = useState(0);
  const block = useMemo<{ drawn?: T }>(() => ({}), [source]);
  const share = useMemo(() => ({ fits: !room || room.left > 0, taken: 0 }), [source, room]);
  const may = can && share.fits;
  const charge = () => {
    const elements = typeof block.drawn === 'string' ? block.drawn.split('</').length : 0;
    const takes = room?.strict ? elements : Math.max(source.length / 4, elements);
    if (room && takes !== share.taken) {
      room.left -= takes - share.taken;
      share.taken = takes;
      if (room.strict && room.left < 0) share.fits = false;
    }
    return elements;
  };
  const drawBlock = () => {
    block.drawn = draw();
    spent += charge();
  };
  if (may && block.drawn === undefined && take(weight)) drawBlock();
  else if (may) charge();
  const waits = may && share.fits && block.drawn === undefined;
  useEffect(() => {
    if (!waits) return;
    const turn = {
      weight,
      draw: () => {
        if (room && room.left + share.taken <= 0) share.fits = false;
        else drawBlock();
        redraw((n) => n + 1);
      },
    };
    waiting.add(turn);
    return () => {
      waiting.delete(turn);
      dispatchEvent(new Event('drawn'));
    };
  }, [waits, share]);
  return may && share.fits ? (block.drawn ?? null) : null;
}

export function HighlightedCode({ code, lang, className, room }: { code: string; lang: string; className?: string; room?: Room }) {
  const resolved = resolveLanguage(lang);
  const weight = resolved ? codeWeight(code) : Infinity;
  const canHighlight = weight <= MAX_CODE_LENGTH;
  const [, setReady] = useState(isHighlightLoaded);
  useEffect(() => {
    if (!canHighlight || isHighlightLoaded()) return;
    let live = true;
    void loadHighlight().then(() => live && setReady(true));
    return () => {
      live = false;
    };
  }, [canHighlight]);

  const colors = () => {
    met.add(resolved!);
    return highlightCodeSync(code, resolved!);
  };
  const html = useDrawn(canHighlight && isHighlightLoaded(), `${resolved}\n${code}`, weight + (met.has(resolved!) ? 0 : FIRST), colors, room);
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

  const html = useDrawn(canRender && isMathLoaded(), `${display}\n${tex}`, 4 * tex.length, () => renderMathSync(tex, display), room);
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
