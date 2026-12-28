import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { LocalBench } from '../agent/bench.ts';
import type { Harness } from '../agent/harness.ts';
import { eachLine } from '../agent/lines.ts';
import { connectRunner, Room } from '../agent/room.ts';

const ODD = 'one\u2028two\u2029three';

test('a line ends at a line feed only, wherever the chunks are cut (K-505)', async () => {
  const input = new PassThrough();
  const lines: string[] = [];
  const closed = new Promise<void>((resolve) => eachLine(input, (line) => lines.push(line), resolve));
  const bytes = Buffer.from(`${ODD}\n\nzwölf 👋\nlast`);
  for (const byte of bytes) input.write(Buffer.from([byte]));
  input.end();
  await closed;
  assert.deepEqual(lines, [ODD, '', 'zwölf 👋', 'last']);
});

test('a turn whose question and answer hold a line separator reaches the harness and comes back (K-505)', async () => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'wcl-')));
  const harness = {
    name: 'Fake',
    asks: true,
    offers: () => ({ knobs: [] }),
    found: async () => ({}),
    refusal: async () => undefined,
    apply: async () => {},
    turn: async (t: { message: string }) => ({ reply: t.message }),
  } as unknown as Harness;
  const room = new Room({ version: '1' });
  const file = path.join(dir, 'k.sock');
  await room.listen(file, {} as Parameters<Room['listen']>[1]);
  const runner = await connectRunner({ file, bench: new LocalBench([harness], undefined, path.join(dir, 'data')), version: '1' });
  try {
    const schema = { type: 'object', properties: { reply: { type: 'string' } } };
    const job = { harness: 'Fake', cwd: dir, session: 's', resume: false, message: ODD, schema, schemas: [schema], setup: { claudeMd: false, skills: [], noAttribution: false } };
    assert.deepEqual((await room.bench.turn(job, { signal: AbortSignal.timeout(5000) })).answer, { reply: ODD });
  } finally {
    runner.close();
    room.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
