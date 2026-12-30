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
