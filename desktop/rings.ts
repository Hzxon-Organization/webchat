interface Answer {
  statusCode: number;
  on(event: 'data', listener: (chunk: Buffer) => void): unknown;
  on(event: 'end' | 'aborted' | 'error', listener: () => void): unknown;
}

export interface RingRequest {
  on(event: 'response', listener: (answer: Answer) => void): unknown;
  on(event: 'error', listener: () => void): unknown;
  end(): void;
  abort(): void;
}

const SILENT_MS = 60_000;

export class Rings {
  live = false;
  private request: RingRequest | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private failures = 0;

  constructor(private readonly options: { request: () => RingRequest; ring: () => void; silentMs?: number; retryMs?: number }) {}

  open() {
    if (this.request) return;
    const request = (this.request = this.options.request());
    const lost = () => {
      if (this.request !== request) return;
      this.close();
      this.timer = setTimeout(() => this.open(), Math.min(60_000, (this.options.retryMs ?? 1000) * 2 ** this.failures++));
    };
    const heard = () => {
      clearTimeout(this.timer);
      this.timer = setTimeout(lost, this.options.silentMs ?? SILENT_MS);
    };
    heard();
    let buffer = '';
    request.on('response', (answer) => {
      if (this.request !== request) return;
      if (answer.statusCode !== 200) return lost();
      this.failures = 0;
      this.live = true;
      heard();
      this.options.ring();
      answer.on('data', (chunk) => {
        if (this.request !== request) return;
        heard();
        buffer += chunk.toString();
        for (let end = buffer.indexOf('\n\n'); end >= 0; end = buffer.indexOf('\n\n')) {
          if (buffer.slice(0, end).includes('event: ring')) this.options.ring();
          buffer = buffer.slice(end + 2);
        }
      });
      for (const event of ['end', 'aborted', 'error'] as const) answer.on(event, lost);
    });
    request.on('error', lost);
    request.end();
  }

  close() {
    clearTimeout(this.timer);
    this.live = false;
    const request = this.request;
    this.request = undefined;
    request?.abort();
  }
}
