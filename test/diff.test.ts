import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { diff, patchRows, patchStart } from '../client/src/diff.ts';

describe('patchRows in client/src/diff.ts (R-125)', () => {
  const shown = (patch: string) => patchRows(patch.split('\n')).map((r) => r && `${r.line ?? ''}${{ same: ' ', added: '+', removed: '-' }[r.kind]}${r.words ? r.words.map((w) => (w.kind === 'same' ? w.text : `[${w.text}]`)).join('') : r.text}`);

  test("hunks number each row in its own file, and a second hunk starts after a gap", () => {
    assert.deepEqual(shown('@@ -4,3 +4,3 @@\n four\n-five\n+FIVE\n six\n@@ -20,1 +20,2 @@\n x\n+y'), ['4 four', '5-five', '5+FIVE', '6 six', null, '20 x', '21+y']);
  });

  test('a blank line that lost its leading space still counts as a line of its hunk', () => {
    assert.deepEqual(shown('@@ -1,4 +1,4 @@\n a\n\n-b\n+B\n c'), ['1 a', '2 ', '3-b', '3+B', '4 c']);
  });

  test('a changed line marks its changed words, and a rewritten one marks none', () => {
    assert.deepEqual(shown('@@ -1,2 +1,2 @@\n-const total = a - b;\n-old\n+const total = a + b;\n+brand new words'), ['1-const total = a [-] b;', '2-old', '1+const total = a [+] b;', '2+brand new words']);
  });

  test("a git diff's file lines show unsigned, a bare @@ only parts hunks, and a missing newline's note is dropped", () => {
    const rows = patchRows(['diff --git a/x b/x', '--- a/x', '+++ b/x', '@@ -1 +1 @@', '-a', '\\ No newline at end of file', '+b', '@@', ' c']);
    assert.deepEqual(
      rows.map((r) => r && `${r.line ?? ''}${r.kind[0]}${r.text}`),
      ['sdiff --git a/x b/x', 's--- a/x', 's+++ b/x', '1ra', '1ab', null, 'sc'],
    );
  });
});

describe('patchStart in client/src/diff.ts (R-40)', () => {
  test('a patch that fits is whole, and says what it takes', () => {
    const { rows, took, cut } = patchStart('@@ -1 +1 @@\n-one\n+two', 100);
    assert.deepEqual([rows.map((r) => r?.text), took, cut], [['one', 'two'], 4 * 3 + (11 + 4 + 4) / 2, false]);
  });

  test('a patch of thousands of rows, or one very long row, shows its start within the room', () => {
    const many = patchStart(`@@ -0,0 +1,9000 @@\n${'+const a = 1;\n'.repeat(9_000)}`, 10_000);
    assert.ok(many.cut && many.took <= 10_000 && many.rows.length > 900, `${many.rows.length} rows took ${many.took}`);
    assert.equal(many.rows.at(-1)!.text, 'const a = 1;', 'a row that does not fit is left out, not cut');
    const long = patchStart(`@@ -1 +1 @@\n-${'a'.repeat(500_000)}\n+b`, 10_000);
    assert.ok(long.cut && long.took <= 10_000 && long.rows[0]!.text.length > 19_000, `took ${long.took}`);
    assert.deepEqual(patchStart('@@ -1 +1 @@\n-a\n+b', 0), { rows: [], took: 0, cut: true });
  });
});

describe('diff in client/src/diff.ts (K-136)', () => {
  const shown = (a: string[], b: string[]) => diff(a, b).map((item) => `${{ same: ' ', added: '+', removed: '-' }[item.kind]}${item.text}`);

  test('a text of 10,000 lines edited at both ends is compared at once, all between its ends as removed, then added', () => {
    const lines = Array.from({ length: 10_000 }, (_, i) => `line ${i}`);
    const started = performance.now();
    const items = shown(['same', 'old top', ...lines, 'old end', 'same'], ['same', 'new top', ...lines, 'new end', 'same']);
    const took = performance.now() - started;
    assert.ok(took < 200, `took ${Math.round(took)} ms`);
    assert.deepEqual([items.length, items[0], items[1], items[10_002], items[10_003], items[20_004], items[20_005]], [20_006, ' same', '-old top', '-old end', '+new top', '+new end', ' same']);
  });

  test('a shorter text still shows only the lines that changed', () => {
    const lines = Array.from({ length: 900 }, (_, i) => `line ${i}`);
    assert.deepEqual(shown(['old top', ...lines, 'old end'], ['new top', ...lines, 'new end']).filter((item) => item[0] !== ' '), ['+new top', '-old top', '+new end', '-old end']);
    assert.deepEqual(shown(['a', 'b', 'c'], ['a', 'B', 'c', 'd']), [' a', '+B', '-b', ' c', '+d']);
  });
});
