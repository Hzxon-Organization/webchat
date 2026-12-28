import type { Readable } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';

// Node's readline also ends a line at U+2028 and U+2029, which JSON holds as they are.
export function eachLine(input: Readable, heard: (line: string) => void, closed: () => void = () => undefined) {
  const decoder = new StringDecoder('utf8');
  let held: string[] = [];
  input
    .on('data', (chunk: Buffer) => {
      const [first, ...rest] = decoder.write(chunk).split('\n');
      held.push(first!);
      for (const next of rest) {
        const line = held.join('');
        held = [next];
        heard(line);
      }
    })
    .on('end', () => {
      const line = held.join('') + decoder.end();
      held = [];
      if (line) heard(line);
      closed();
    })
    // On Linux a child's pipes are socket pairs, so one that exits with output unread resets them, and the read fails.
    .on('error', () => undefined);
}
