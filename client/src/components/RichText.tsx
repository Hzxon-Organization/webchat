import { Fragment, useEffect, useState } from 'react';
import { MAX_CODE_LENGTH, highlightCodeSync, isHighlightLoaded, loadHighlight, resolveLanguage } from '../highlight';
import { MAX_MATH_LENGTH, isMathLoaded, loadMath, renderMathSync } from '../math';

export function HighlightedCode({ code, lang, className }: { code: string; lang: string; className?: string }) {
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

  const html = canHighlight ? highlightCodeSync(code, resolved!) : null;
  if (html !== null) return <code className={className} dangerouslySetInnerHTML={{ __html: html }} />;
  return <code className={className}>{code}</code>;
}

export function MathFormula({
  tex,
  raw,
  display,
  inlineWrapper = false,
}: {
  tex: string;
  raw: string;
  display: boolean;
  inlineWrapper?: boolean;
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

  const html = canRender ? renderMathSync(tex, display) : null;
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
