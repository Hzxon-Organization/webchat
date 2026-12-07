import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { reverts } from '../agent/reverts.ts';

const OID = '0123456789abcdef0123456789abcdef01234567';

describe('a merged pull request that reverts a run’s (K-80)', () => {
  test('is found by the Revert button’s line or by git’s', () => {
    assert.ok(reverts('Reverts acme/app#7', 'acme/app', 7));
    assert.ok(reverts('Reverts #7\n\nIt broke sums.', 'acme/app', 7));
    assert.ok(reverts('Revert "fix: Sums"\n\nThis reverts commit 0123456789abcdef0123456789abcdef01234567.', 'acme/app', 7, OID));
    assert.ok(reverts('This reverts commit 0123456.', 'acme/app', 7, OID.toUpperCase()), 'a short sha, in either case');
  });

  test('is not found in an unrelated pull request', () => {
    assert.ok(!reverts('Fixes the sums, as #7 asked.', 'acme/app', 7, OID));
    assert.ok(!reverts('Reverts acme/app#70', 'acme/app', 7), 'another number');
    assert.ok(!reverts('Reverts other/app#7', 'acme/app', 7), 'another repository');
    assert.ok(!reverts('This reverts commit fedcba9876543210.', 'acme/app', 7, OID), 'another commit');
    assert.ok(!reverts('This reverts commit 0123456.', 'acme/app', 7), 'no merge commit to compare');
    assert.ok(!reverts('', 'acme/app', 7, OID));
  });
});
