import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { changeMarks } from '../client/src/diff.ts';

// Readable marks: [+added+] and [-removed-].
const marks = (before: string, after: string) => {
  let open = '';
  return changeMarks(before, after).replace(/[\u0001-\u0003]/g, (m) => (m === '\u0003' ? (open === '\u0001' ? '+]' : '-]') : ((open = m), m === '\u0001' ? '[+' : '[-')));
};

describe('changeMarks in client/src/diff.ts (R-108)', () => {
  test('a rewritten sentence of a long paragraph is the only one marked', () => {
    const before = 'One stays. Two goes away.\nThree stays! Four stays?';
    const after = 'One stays. Two is new.\nThree stays! Four stays?';
    assert.equal(marks(before, after), 'One stays. [-Two goes away.-] [+Two is new.+]\nThree stays! Four stays?');
  });

  test('a removed sentence shows struck through where it stood, and one removed at the end in a paragraph of its own', () => {
    assert.equal(marks('A. B. C.', 'A. C.'), 'A. [-B.-] C.');
    assert.equal(marks('A. B.', 'A.'), 'A.\n\n[-B.-]');
  });

  test('a full stop in a code span ends no sentence, and the text around the marks stays as written', () => {
    assert.equal(marks('Run `a. b` now. Then stop.', 'Run `a. b` now. Then go.'), 'Run `a. b` now. [-Then stop.-] [+Then go.+]');
    assert.equal(marks('Why: x.\n\n- One.\n- Two.', 'Why: x.\n\n- One.\n- [ ] Three.'), 'Why: x.\n\n- One.\n- [ ] [-Two.-] [+Three.+]');
  });

  test('rewrapping changes nothing, and a code block is marked as a whole on lines of its own', () => {
    assert.equal(marks('One two\nthree.', 'One two three.'), 'One two three.');
    assert.equal(marks('A.', 'A.\n\n```\nx. y\n```'), 'A.\n\n\n[+\n```\nx. y\n```\n+]\n');
  });

  test('a new text with nothing before it is all marked, and the marks it holds are dropped', () => {
    assert.equal(marks('', 'New.'), '[+New.+]');
    assert.equal(marks('Same.', 'Same.\u0001'), 'Same.');
  });
});
