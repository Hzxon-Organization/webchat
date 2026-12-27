import { useEffect, useRef, useState, type RefObject } from 'react';

const holdsFiles = (event: DragEvent) => event.dataTransfer!.types.includes('Files');

// A browser opens a dropped file, in a new tab or in place of the page, unless the page prevents both events.
export function catchFiles(): () => void {
  const refuse = (event: DragEvent) => {
    if (event.defaultPrevented || !holdsFiles(event)) return;
    event.preventDefault();
    event.dataTransfer!.dropEffect = 'none';
  };
  window.addEventListener('dragover', refuse);
  window.addEventListener('drop', refuse);
  return () => {
    window.removeEventListener('dragover', refuse);
    window.removeEventListener('drop', refuse);
  };
}

export function useFileDrop(inside: RefObject<HTMLElement | null>, around: string, onFiles: ((files: File[]) => void) | undefined) {
  const [area, setArea] = useState<Element | null>(null);
  const take = useRef(onFiles);
  take.current = onFiles;
  useEffect(() => {
    if (!onFiles) return;
    const own = inside.current!.closest(around)!;
    const lands = (event: DragEvent) => holdsFiles(event) && own.contains(event.target as Node);
    const onOver = (event: DragEvent) => {
      if (holdsFiles(event)) setArea(own);
      if (lands(event)) event.preventDefault();
    };
    // A dragleave names no related target when the drag leaves the page.
    const onLeave = (event: DragEvent) => {
      if (!event.relatedTarget) setArea(null);
    };
    const onDrop = (event: DragEvent) => {
      setArea(null);
      if (!lands(event)) return;
      event.preventDefault();
      take.current!([...event.dataTransfer!.files]);
    };
    document.addEventListener('dragover', onOver);
    document.addEventListener('dragleave', onLeave);
    document.addEventListener('drop', onDrop);
    return () => {
      setArea(null);
      document.removeEventListener('dragover', onOver);
      document.removeEventListener('dragleave', onLeave);
      document.removeEventListener('drop', onDrop);
    };
  }, [!onFiles]);
  return area;
}
