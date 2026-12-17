import assert from 'node:assert/strict';
import test from 'node:test';
import {
  materializeGap, referenceLeapAuthority, referenceMelbourneAuthority, resolveTemporalClaim, resolveWtc,
  type WtcAuthority,
} from './index.js';

const melbourne = 'Australia/Melbourne';
const transition = Date.parse('2025-10-04T16:00:00Z') / 1000;
const authority: WtcAuthority = {
  identity: { id: 'example:fixture', release: 'test', sha256: 'ab'.repeat(32) },
  coverage: { from: '2025-01-01', untilExclusive: '2026-01-01' },
  zone: name => name === melbourne
    ? { initialOffset: 36000, transitions: [{ epoch: transition, offset: 39600 }] }
    : undefined,
};

test('an explicit gap transform requires target precision and preserves its source', () => {
  const claim = '2025-10-05T02:30:00.25-00:00&Australia/Melbourne';
  const missing = resolveWtc(claim, { authority, gapPolicy: 'nextValid' });
  assert.equal(missing.diagnostic, 'target_precision_required');
  const result = resolveWtc(claim, { authority, gapPolicy: 'previousValid', targetFractionDigits: 9 });
  assert.equal(result.claim, claim);
  assert.equal(result.zoneMapping?.cardinality, 'zero');
  assert.equal(result.offsetAgreement, 'unknown');
  assert.equal(result.disposition, 'transformed');
  assert.equal(result.value, '2025-10-05T01:59:59.999999999+10:00&Australia/Melbourne');
  assert.deepEqual(result.authority, authority.identity);
});

test('the legacy materializer refuses a contradicted leap claim as a timezone gap', () => {
  const leap = resolveTemporalClaim('2016-12-30T23:59:60Z', {
    profile: 'aeon.test.temporal.leap-aware.v1',
    authorities: { leapSeconds: referenceLeapAuthority },
  });
  assert.equal(leap.mappingCardinality, 'zero');
  assert.equal(leap.authorityAssessment, 'contradicted');
  assert.equal(materializeGap(leap, 'nextValid', referenceMelbourneAuthority).outcome, 'rejected');
});
