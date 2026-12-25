import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { CloseIcon, DownloadIcon, ZoomInIcon, ZoomOutIcon } from '../components/icons';
import { useModal } from './Dialog';
import styles from './ImageLightbox.module.css';

export const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5] as const;
const MIN_ZOOM = ZOOM_STEPS[0];
const MAX_ZOOM = ZOOM_STEPS[ZOOM_STEPS.length - 1];
const STAGE_PADDING = 16;
const DRAG_THRESHOLD = 4;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function zoomStep(current: number, direction: 1 | -1): number {
  if (direction > 0) return ZOOM_STEPS.find((step) => step > current + 0.001) ?? MAX_ZOOM;
  for (let i = ZOOM_STEPS.length - 1; i >= 0; i--) {
    if (ZOOM_STEPS[i]! < current - 0.001) return ZOOM_STEPS[i]!;
  }
  return MIN_ZOOM;
}

type Anchor = { fx: number; fy: number; ox: number; oy: number };
type DragState = { pointerId: number; x: number; y: number; left: number; top: number; moved: boolean };

export interface ImageLightboxProps {
  src: string;
  name: string;
  width?: number;
  height?: number;
  onClose: () => void;
}

export function ImageLightbox({ src, name, width, height, onClose }: ImageLightboxProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const titleId = useId();
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(1);
  zoomRef.current = zoom;
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(
    width && height ? { width, height } : null,
  );
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [dragging, setDragging] = useState(false);
  const anchorRef = useRef<Anchor | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const suppressImageClick = useRef(false);
  const downOnBackdrop = useRef(false);

  useModal(dialogRef);

  useEffect(() => {
    setNatural(width && height ? { width, height } : null);
    setZoom(1);
  }, [src, width, height]);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const measure = () => setStageSize({ width: stage.clientWidth, height: stage.clientHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  const anchorAt = (clientX: number, clientY: number): Anchor | null => {
    const stage = stageRef.current;
    const img = imageRef.current;
    if (!stage || !img) return null;
    const imgRect = img.getBoundingClientRect();
    const stageRect = stage.getBoundingClientRect();
    return {
      fx: imgRect.width > 0 ? clamp((clientX - imgRect.left) / imgRect.width, 0, 1) : 0.5,
      fy: imgRect.height > 0 ? clamp((clientY - imgRect.top) / imgRect.height, 0, 1) : 0.5,
      ox: clientX - stageRect.left,
      oy: clientY - stageRect.top,
    };
  };

  const anchorCenter = (): Anchor | null => {
    const stage = stageRef.current;
    if (!stage) return null;
    const rect = stage.getBoundingClientRect();
    return anchorAt(rect.left + stage.clientWidth / 2, rect.top + stage.clientHeight / 2);
  };

  const applyZoom = (next: number, anchor: Anchor | null) => {
    const clamped = Math.round(clamp(next, MIN_ZOOM, MAX_ZOOM) * 100) / 100;
    if (Math.abs(clamped - zoomRef.current) < 0.001) return;
    anchorRef.current = anchor;
    setZoom(clamped);
  };

  const step = (direction: 1 | -1) => applyZoom(zoomStep(zoomRef.current, direction), anchorCenter());
  const reset = () => applyZoom(1, null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    const stage = stageRef.current;
    const img = imageRef.current;
    const anchor = anchorRef.current;
    anchorRef.current = null;
    if (dialog) {
      const active = document.activeElement;
      if (active instanceof HTMLButtonElement && dialog.contains(active) && active.disabled) {
        dialog.focus();
      }
    }
    if (!stage || !img) return;
    if (Math.abs(zoom - 1) < 0.001 && !anchor) {
      stage.scrollLeft = 0;
      stage.scrollTop = 0;
      return;
    }
    if (!anchor) return;
    stage.scrollLeft = img.offsetLeft + anchor.fx * img.offsetWidth - anchor.ox;
    stage.scrollTop = img.offsetTop + anchor.fy * img.offsetHeight - anchor.oy;
  }, [zoom]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const delta = event.deltaMode === 1 ? event.deltaY * 20 : event.deltaMode === 2 ? event.deltaY * 300 : event.deltaY;
      const next = zoomRef.current * Math.exp(-delta * 0.003);
      applyZoom(next, anchorAt(event.clientX, event.clientY));
    };
    dialog.addEventListener('wheel', onWheel, { passive: false });
    return () => dialog.removeEventListener('wheel', onWheel);
  }, []);

  const availWidth = Math.max(0, stageSize.width - STAGE_PADDING * 2);
  const availHeight = Math.max(0, stageSize.height - STAGE_PADDING * 2);
  const fitScale =
    natural && availWidth > 0 && availHeight > 0 ? Math.min(availWidth / natural.width, availHeight / natural.height, 1) : 0;
  const fitWidth = natural ? natural.width * fitScale : 0;
  const fitHeight = natural ? natural.height * fitScale : 0;
  const isFit = Math.abs(zoom - 1) < 0.001;
  const canPan =
    fitWidth > 0 && fitHeight > 0 && (fitWidth * zoom > availWidth + 1 || fitHeight * zoom > availHeight + 1);
  const imageStyle =
    fitWidth > 0 && fitHeight > 0
      ? {
          width: `${Math.round(fitWidth * zoom)}px`,
          height: `${Math.round(fitHeight * zoom)}px`,
          maxWidth: isFit ? '100%' : 'none',
          maxHeight: isFit ? '100%' : 'none',
        }
      : undefined;

  const percent = Math.round(zoom * 100);

  function onKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key === 'Escape') {
      // Chrome skips a second cancel without a click in between, so Escape closes here first.
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      step(1);
    } else if (event.key === '-' || event.key === '_') {
      event.preventDefault();
      step(-1);
    } else if (event.key === '0') {
      event.preventDefault();
      reset();
    }
  }

  const isBackdrop = (target: EventTarget | null) => target === dialogRef.current || target === stageRef.current;

  function onBackdropMouseDown(event: MouseEvent<HTMLDialogElement>) {
    downOnBackdrop.current = isBackdrop(event.target);
  }

  function onBackdropClick(event: MouseEvent<HTMLDialogElement>) {
    if (downOnBackdrop.current && isBackdrop(event.target)) onClose();
    downOnBackdrop.current = false;
  }

  function onStagePointerDown(event: PointerEvent<HTMLDivElement>) {
    suppressImageClick.current = false;
    const stage = stageRef.current;
    if (!stage || event.pointerType !== 'mouse' || event.button !== 0 || !canPan) return;
    if (event.target !== imageRef.current) return;
    dragRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      left: stage.scrollLeft,
      top: stage.scrollTop,
      moved: false,
    };
  }

  function onStagePointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    const stage = stageRef.current;
    if (!drag || !stage || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD) {
      drag.moved = true;
      setDragging(true);
      stage.setPointerCapture?.(event.pointerId);
    }
    if (drag.moved) {
      stage.scrollLeft = drag.left - dx;
      stage.scrollTop = drag.top - dy;
    }
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    const stage = stageRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (drag.moved) {
      suppressImageClick.current = true;
      window.setTimeout(() => (suppressImageClick.current = false), 0);
      setDragging(false);
      if (stage?.hasPointerCapture?.(event.pointerId)) stage.releasePointerCapture(event.pointerId);
    }
  }

  function onImageClick(event: MouseEvent<HTMLImageElement>) {
    if (suppressImageClick.current) {
      suppressImageClick.current = false;
      return;
    }
    if (event.detail > 1) return;
    if (isFit) applyZoom(2, anchorAt(event.clientX, event.clientY));
    else reset();
  }

  return (
    <dialog
      ref={dialogRef}
      tabIndex={-1}
      aria-labelledby={titleId}
      className={styles.dialog}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={onKeyDown}
      onMouseDown={onBackdropMouseDown}
      onClick={onBackdropClick}
    >
      <header className={styles.toolbar}>
        <h2 id={titleId} className={styles.title} title={name}>
          {name}
        </h2>
        <div className={styles.controls} role="group" aria-label="Zoom controls">
          <button
            type="button"
            className="btn btn-icon sm"
            aria-label="Zoom out"
            title="Zoom out (-)"
            disabled={zoom <= MIN_ZOOM + 0.001}
            onClick={() => step(-1)}
          >
            <ZoomOutIcon width={18} height={18} />
          </button>
          <button
            type="button"
            className={`btn btn-quiet sm ${styles.level}`}
            aria-label={isFit ? 'Fitted to screen' : `Zoom ${percent}%, reset to fit`}
            title={isFit ? 'Fitted to screen' : 'Reset to fit (0)'}
            disabled={isFit}
            onClick={reset}
          >
            {isFit ? 'Fit' : `${percent}%`}
          </button>
          <button
            type="button"
            className="btn btn-icon sm"
            aria-label="Zoom in"
            title="Zoom in (+)"
            disabled={zoom >= MAX_ZOOM - 0.001}
            onClick={() => step(1)}
          >
            <ZoomInIcon width={18} height={18} />
          </button>
        </div>
        <a
          className={`btn btn-secondary sm ${styles.download}`}
          href={src}
          download={name}
          aria-label={`Download ${name}`}
          title={`Download ${name}`}
        >
          <DownloadIcon width={16} height={16} />
          <span>Download</span>
        </a>
        <button
          type="button"
          className={`btn btn-icon sm ${styles.close}`}
          aria-label="Close"
          title="Close (Esc)"
          data-autofocus
          onClick={onClose}
        >
          <CloseIcon width={18} height={18} />
        </button>
      </header>
      <div
        ref={stageRef}
        className={`${styles.stage} ${dragging ? styles.dragging : ''}`}
        onPointerDown={onStagePointerDown}
        onPointerMove={onStagePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <img
          ref={imageRef}
          src={src}
          alt={name}
          draggable={false}
          className={`${styles.image} ${canPan ? styles.canPan : ''}`}
          style={imageStyle}
          onLoad={(event) => {
            const img = event.currentTarget;
            if (img.naturalWidth > 0 && img.naturalHeight > 0) {
              setNatural({ width: img.naturalWidth, height: img.naturalHeight });
            }
          }}
          onClick={onImageClick}
        />
      </div>
    </dialog>
  );
}
