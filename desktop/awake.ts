import fs from 'node:fs';
import path from 'node:path';

export interface PowerSaveBlocker {
  start(type: 'prevent-app-suspension'): number;
  stop(id: number): void;
  isStarted(id: number): boolean;
}

function readEnabled(file: string): boolean {
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as { keepAwake?: unknown };
    return typeof saved?.keepAwake === 'boolean' ? saved.keepAwake : true;
  } catch {
    return true;
  }
}

export class KeepAwake {
  private on: boolean;
  private busy = false;
  private stopped = false;
  private id?: number;

  constructor(
    private readonly blocker: PowerSaveBlocker,
    private readonly file: string,
  ) {
    this.on = readEnabled(file);
  }

  get enabled() {
    return this.on;
  }

  get holding() {
    return this.id !== undefined;
  }

  setEnabled(on: boolean) {
    this.on = on;
    this.sync();
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify({ keepAwake: on }));
    } catch {}
  }

  setBusy(busy: boolean) {
    this.busy = busy;
    this.sync();
  }

  stop() {
    this.stopped = true;
    this.sync();
  }

  private sync() {
    const want = this.on && this.busy && !this.stopped;
    if (want && this.id === undefined) {
      this.id = this.blocker.start('prevent-app-suspension');
    } else if (!want && this.id !== undefined) {
      if (this.blocker.isStarted(this.id)) this.blocker.stop(this.id);
      this.id = undefined;
    }
  }
}
