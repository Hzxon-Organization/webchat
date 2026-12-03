import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COPY_MARK, copyOf, proposalOf, readCard } from '../shared/board.ts';

// A card in the form the board writes it: heading, status line, then the body if there is one.
const card = (id: string, title: string, status: string, body = '') => `### ${id}: ${title}\n\nStatus: ${status}.${body && `\n\n${body}`}`;

const decisionsHeader = `# Decisions\n\n${COPY_MARK} Decisions column of the project's board in WebChat. The board in WebChat is the real one: change an entry there, and the owner's agent rewrites this file to match. Nobody edits this file by hand. To suggest a change from the code, a pull request proposes a new decision as a file under \`docs/decisions/\`, or a change to one as \`docs/decisions/D-12.md\`. Find an entry by its number, such as D-021.`;
const roadmapHeader = `# Roadmap\n\n${COPY_MARK} Roadmap column of the project's board in WebChat. The board in WebChat is the real one: change an entry there, and the owner's agent rewrites this file to match. Nobody edits this file by hand. To suggest a change from the code, a pull request proposes a new entry as a file under \`docs/roadmap/\`, named by a short name such as \`new-bark-banner.md\`, or a change to one as \`docs/roadmap/K-12.md\`.`;

test('a status in the old words reads in the new ones, with the rest of its line kept (the board-lanes decision)', () => {
  const status = (line: string) => readCard(`### K-1: Bug\n\nStatus: ${line}.`)!.status;
  assert.equal(status('In progress: Ann’s agent'), 'Running: Ann’s agent');
  assert.equal(status('IN PROGRESS on branch x'), 'Running on branch x');
  assert.equal(status('Next'), 'Ready');
  assert.equal(status('Planned for June'), 'Ready for June');
  assert.equal(status('Nextcloud is done'), 'Nextcloud is done', 'only a whole word');
  assert.equal(status('Open'), 'Open');
});

test('a card reads as its id, number, title, status and body, and keeps its zero padding (R-040)', () => {
  assert.deepEqual(readCard('\n### R-005: Photos and files\n\nStatus: Ready. Set aside.\n\nWhy: x.\n\nScope: y.\n'), {
    kind: 'R',
    number: 5,
    id: 'R-005',
    title: 'Photos and files',
    status: 'Ready. Set aside',
    body: 'Why: x.\n\nScope: y.',
  });
  assert.deepEqual(readCard('### Q-1: Does it?\n\nIt might.'), { kind: 'Q', number: 1, id: 'Q-1', title: 'Does it?', status: '', body: 'It might.' });
  assert.deepEqual(readCard('### D-13: Only a heading'), { kind: 'D', number: 13, id: 'D-13', title: 'Only a heading', status: '', body: '' });
});

test('a heading or status line with a long run of spaces reads at once, as before', () => {
  const timed = <T>(read: () => T): T => {
    const started = performance.now();
    const result = read();
    assert.ok(performance.now() - started < 500, `took ${performance.now() - started} ms`);
    return result;
  };
  const spaces = ' '.repeat(60_000);
  assert.equal(timed(() => readCard(`### K-1: a${spaces}x\n\nStatus: Open.`))?.title, `a${spaces}x`);
  assert.equal(timed(() => readCard(`### K-1: Bug\n\nStatus: a${spaces}b.`))?.status, `a${spaces}b`);
  assert.deepEqual(readCard(`### K-1:${spaces}Bug${spaces}\n\nStatus:${spaces}Open.${spaces}`), { kind: 'K', number: 1, id: 'K-1', title: 'Bug', status: 'Open', body: '' });
});

test('a text without a card heading as its first line is no card (R-040)', () => {
  for (const text of ['', '\n\n', 'Status: Open.', '## K-1: Two hashes', '### Title only', '### X-1: Unknown kind', '### K: No number', 'Text\n### K-1: Not first']) {
    assert.equal(readCard(text), null, JSON.stringify(text));
  }
});

test('the decisions copy lists the held decisions in number order, then the superseded ones (R-040)', () => {
  const d1 = card('D-001', 'First', 'Accepted 2026-11-01', 'One.');
  const d2 = card('D-2', 'Replaced', 'superseded by D-12 in #5', 'Two.');
  const d3 = card('D-3', 'Third', 'Partly superseded by D-12', 'Three.');
  const d12 = card('D-12', 'Twelfth', 'Proposed');
  const d13 = card('D-13', 'Gone too', 'Superseded by D-12');
  const copy = copyOf('decisions', [`\n${d12}\n\n`, d13, d3, d2, 'Not a card.', d1]);
  assert.equal(copy, `${decisionsHeader}\n\n${d1}\n\n${d3}\n\n${d12}\n\n## Superseded\n\n${d2}\n\n${d13}\n`);
});

test('the decisions copy has no Superseded heading when nothing is superseded, and ends in one newline (R-040)', () => {
  const copy = copyOf('decisions', [card('D-2', 'Two', 'Proposed'), card('D-1', 'One', 'Accepted')]);
  assert.ok(copy.startsWith(`# Decisions\n\n${COPY_MARK} Decisions column`));
  assert.ok(!copy.includes('## Superseded'));
  assert.ok(copy.endsWith('Status: Proposed.\n') && !copy.endsWith('\n\n'));
  assert.equal(copyOf('decisions', []), `${decisionsHeader}\n`, 'an empty column is its header');
});

test('the roadmap copy files each card by its status, or by its kind, in the order of its sections (R-040)', () => {
  const copy = copyOf('roadmap', [
    card('R-9', 'Late idea', 'Idea', 'Why.'),
    card('Q-2', 'Question', 'Open'),
    card('K-4', 'Issue', 'Open'),
    card('R-2', 'Early idea', 'Blocked on Q-2'),
    card('K-3', 'Reviewed', 'In review: o/r#3'),
    card('K-2', 'Held', 'Waiting for a decision'),
    card('R-5', 'Working', 'IN PROGRESS on branch x'),
    card('R-6', 'Picked', 'Running: Ann’s agent'),
    card('R-7', 'Waiting to be picked', 'Ready'),
    card('Q-7', 'Held up', 'Planned'),
    card('K-8', 'Next up', 'next'),
    card('K-1', 'Gone', 'Dropped on 2026-11-04'),
    card('R-4', 'Shipped', 'Done in #3', 'Left out of the copy.'),
    card('K-6', 'Repaired', 'Fixed in #4', 'Left out too.'),
    card('Q-1', 'First question', 'Open'),
  ]);
  const outline = copy.split('\n').filter((l) => /^#{1,3} /.test(l));
  assert.deepEqual(outline, [
    '# Roadmap',
    '## Running',
    '### R-5: Working',
    '### R-6: Picked',
    '### K-2: Held',
    '### K-3: Reviewed',
    '## Ready',
    '### R-7: Waiting to be picked',
    '### K-8: Next up',
    '### Q-7: Held up',
    '## Ideas',
    '### R-2: Early idea',
    '### R-9: Late idea',
    '## Known issues',
    '### K-4: Issue',
    '## Open questions',
    '### Q-1: First question',
    '### Q-2: Question',
    '## Dropped',
    '### K-1: Gone',
    '## Done',
  ]);
  assert.ok(copy.startsWith(`${roadmapHeader}\n\n## Running\n\n### R-5: Working\n\nStatus: IN PROGRESS on branch x.\n\n### R-6`));
  assert.ok(copy.endsWith('\n') && !copy.endsWith('\n\n'));
  assert.ok(!copy.includes('Left out'), 'a Done card is only its row');
});

test('the roadmap copy shows only the sections that have cards (R-040)', () => {
  const idea = card('R-1', 'Idea', 'Idea', 'Why.');
  const done = card('R-021', 'Project board of decisions and roadmap cards', 'Done in #75', 'Gone from the copy.');
  assert.equal(copyOf('roadmap', [done, idea]), `${roadmapHeader}\n\n## Ideas\n\n${idea}\n\n## Done\n\n| Work | Where |\n| --- | --- |\n| R-021: Project board of decisions and roadmap cards | #75 |\n`);
  assert.equal(copyOf('roadmap', []), `${roadmapHeader}\n`);
  assert.ok(copyOf('roadmap', [card('D-1', 'Typed in the wrong column', 'Accepted')]).includes('## Ideas\n\n### D-1: '), 'a decision in the roadmap is not dropped');
});

test('the Done table gives the pull requests as Where, escapes pipes and orders its rows (R-040)', () => {
  const rows = copyOf('roadmap', [
    card('K-12', 'Late', 'Fixed in #43'),
    card('R-27', 'Several', 'Done in #85, #86 and #89'),
    card('K-10', 'Same pull request', 'Done in #7'),
    card('K-9', 'Same pull request, lower number', 'Done in #7'),
    card('R-3', 'Same pull request, an idea', 'Done in #7'),
    card('K-5', 'Pipes | in the title', 'Done in #1'),
    card('K-20', 'No number', 'Fixed in 74d53ff'),
    card('R-1', 'No number either', 'Done on 2026-11-06 by a|b'),
    card('K-21', 'The first number counts', 'Done in #90, then #2'),
  ])
    .split('\n')
    .filter((l) => l.startsWith('| ') && !l.startsWith('| Work') && !l.startsWith('| ---'));
  assert.deepEqual(rows, [
    '| K-5: Pipes \\| in the title | #1 |',
    '| R-3: Same pull request, an idea | #7 |',
    '| K-9: Same pull request, lower number | #7 |',
    '| K-10: Same pull request | #7 |',
    '| K-12: Late | #43 |',
    '| R-27: Several | #85, #86, #89 |',
    '| K-21: The first number counts | #90, #2 |',
    '| R-1: No number either | Done on 2026-11-06 by a\\|b |',
    '| K-20: No number | Fixed in 74d53ff |',
  ]);
});

test('text with Windows line endings reads the same as text without (R-040)', () => {
  const text = '### K-12: Push fails\n\nStatus: Fixed in #43.\n\nSeen: here.\nMore.\n';
  assert.deepEqual(readCard(text.replace(/\n/g, '\r\n')), readCard(text));
  assert.deepEqual(proposalOf('docs/roadmap/K-12.md', text.replace(/\n/g, '\r\n')), proposalOf('docs/roadmap/K-12.md', text));
  assert.equal(readCard(text.replace(/\n/g, '\r\n'))?.body, 'Seen: here.\nMore.');
});

test('a file named by an id proposes a change to that card (R-040)', () => {
  assert.deepEqual(proposalOf('docs/roadmap/K-12.md', '\n### K-12: Push fails with bad keys\n\nStatus: Fixed in #43.\n\nSeen: here.\n'), {
    kind: 'K',
    id: 'K-12',
    title: 'Push fails with bad keys',
    status: 'Fixed in #43',
    body: 'Seen: here.',
  });
  assert.deepEqual(proposalOf('docs/decisions/D-012.md', '### D-012: Keys rotate'), { kind: 'D', id: 'D-012', title: 'Keys rotate', body: '' });
});

test('a heading without an id proposes a new card of the kind it names, or of its folder (R-040)', () => {
  assert.deepEqual(proposalOf('docs/roadmap/new-bark-banner.md', '### Bark banner\n\nWhy: x.'), { kind: 'R', title: 'Bark banner', body: 'Why: x.' });
  assert.deepEqual(proposalOf('docs/roadmap/new-question.md', '### Q: Should it?\n\nStatus: Open.\n\nMaybe.'), { kind: 'Q', title: 'Should it?', status: 'Open', body: 'Maybe.' });
  assert.deepEqual(proposalOf('docs/decisions/x.md', '### D: Keep it\n\nWhy: it works.'), { kind: 'D', title: 'Keep it', body: 'Why: it works.' });
  assert.equal(proposalOf('docs/decisions/y.md', '### Keep it too')?.kind, 'D');
});

test('a status that wraps over lines is the whole first paragraph, as the board reads it', () => {
  assert.deepEqual(proposalOf('docs/roadmap/new-gate.md', '### K: Gate\n\nStatus: Done in #276. Needs the\ndecision in new-overlap-blocks.md.\n\nWhy: x.'), {
    kind: 'K',
    title: 'Gate',
    status: 'Done in #276. Needs the decision in new-overlap-blocks.md',
    body: 'Why: x.',
  });
});

test('the README and a file with no heading propose nothing (R-040)', () => {
  assert.equal(proposalOf('docs/roadmap/README.md', '### R-1: Looks like a card\n\nStatus: Idea.'), null);
  assert.equal(proposalOf('README.md', '### Title'), null);
  assert.equal(proposalOf('docs/roadmap/notes.md', 'Just text.\n\n### Title later'), null);
  assert.equal(proposalOf('docs/roadmap/notes.md', '## Two hashes\n'), null);
  assert.equal(proposalOf('docs/roadmap/empty.md', ''), null);
});
