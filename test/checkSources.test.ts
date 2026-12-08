import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readSources, sourcesLine } from '../shared/board.ts';
import { checkedOf } from '../agent/drafts.ts';

const sources = { commit: 'bb6e0c3a1f', files: ['client/src/GithubView.tsx', 'client/src/PullTags.tsx.'], decisions: ['D-150'], cards: ['K-1, K-2'], pulls: [] };

test('a check’s sources make one line that reads back as its groups (D-221)', () => {
  const line = sourcesLine(sources, 500);
  assert.equal(line, 'Code at bb6e0c3: client/src/GithubView.tsx, client/src/PullTags.tsx. Decisions: D-150. Cards: K-1 K-2.');
  assert.deepEqual(readSources(line), [
    { label: 'Code at bb6e0c3', items: ['client/src/GithubView.tsx', 'client/src/PullTags.tsx'] },
    { label: 'Decisions', items: ['D-150'] },
    { label: 'Cards', items: ['K-1 K-2'] },
  ]);
});

test('a line past its limit counts what it drops, and still reads back (D-221)', () => {
  const line = sourcesLine({ ...sources, files: Array.from({ length: 30 }, (_, i) => `src/file${i}.ts`) }, 120);
  assert.ok(line.length <= 120);
  assert.match(readSources(line)![0]!.items.at(-1)!, /^\d+ more$/);
});

test('an agent’s own words from before the groups read as none, and a check of nothing says so (D-221)', () => {
  assert.equal(readSources('origin/main bb6e0c3: client/src/x.tsx (LANES); docs D-150.'), undefined);
  assert.equal(readSources(sourcesLine({ files: [], decisions: [], cards: [], pulls: [] }, 500)), undefined);
  assert.equal(checkedOf({ checked: 'Read the board.' }), 'Read the board.');
  assert.equal(checkedOf({ sources: { files: [], decisions: ['D-1'], cards: [], pulls: [] } }), 'Decisions: D-1.');
});
