import assert from 'node:assert/strict';
import test from 'node:test';
import {
  exportWtc, materializeGap, materializeWtcGap, referenceLeapAuthority, referenceMelbourneAuthority, resolveTemporalClaim, resolveWtc,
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

test('resolved export uses the zone projection for UTC and temporal-authoritative claims', () => {
  for (const [claim, policy, wanted] of [
    ['2025-10-05T02:30:00Z&Australia/Melbourne', {}, '2025-10-05T13:30:00+11:00&Australia/Melbourne'],
    ['2025-10-05T03:30:00+10:00&Australia/Melbourne',
      { conflictAuthority: 'temporal' } as const, '2025-10-05T04:30:00+11:00&Australia/Melbourne'],
  ] as const) {
    const prior = resolveWtc(claim, { authority, ...policy });
    const out = exportWtc(prior, { target: 'resolved-wtc' });
    assert.equal(out.value, wanted);
    assert.equal(out.disposition, 'transformed');
    assert.equal(resolveWtc(wanted, { authority }).selected?.instant, prior.selected?.instant);
  }
});

test('resolved export retains a materialized gap and a missing offset has no loss', () => {
  const gap = resolveWtc('2025-10-05T02:30:00.25&Australia/Melbourne',
    { authority, gapPolicy: 'nextValid', targetFractionDigits: 3 });
  const exported = exportWtc(gap, { target: 'resolved-wtc', targetFractionDigits: 3 });
  assert.equal(exported.value, gap.value);
  assert.ok('losses' in exported);
  assert.deepEqual(exported.losses, ['civilCoordinate']);
  const restricted = exportWtc(gap, { target: 'resolved-wtc', targetFractionDigits: 2 });
  assert.ok('diagnostic' in restricted);
  assert.equal(restricted.diagnostic, 'target_precision_loss');
  const shorterGap = resolveWtc(gap.claim,
    { authority, gapPolicy: 'nextValid', targetFractionDigits: 1 });
  assert.equal(exportWtc(shorterGap, { target: 'resolved-wtc', targetFractionDigits: 1 }).value, shorterGap.value);
  const ordinary = resolveWtc('2025-10-05T13:30:00&Australia/Melbourne', { authority });
  const noLoss = exportWtc(ordinary, { target: 'drop-offset' });
  assert.equal(noLoss.value, ordinary.claim);
  assert.equal(noLoss.disposition, 'preserved');
});

test('gap assessment snapshots authority identity and refuses unrepresentable years', () => {
  const identity = { ...authority.identity };
  const provider = { ...authority, identity };
  const prior = resolveWtc('2025-10-05T02:30:00&Australia/Melbourne', { authority: provider });
  identity.release = 'later-build';
  assert.equal(prior.authority?.release, authority.identity.release);
  assert.equal(materializeWtcGap(prior, 'nextValid', 3, provider).diagnostic, 'authority_mismatch');
  const edge: WtcAuthority = {
    ...authority,
    coverage: { from: '0001-01-01', untilExclusive: '0001-01-02' },
    zone: () => ({ initialOffset: 0, transitions: [{ epoch: Date.parse('0001-01-01T00:00:00Z') / 1000, offset: 3600 }] }),
  };
  const unrepresentable = resolveWtc('0001-01-01T00:30:00&Australia/Melbourne',
    { authority: edge, gapPolicy: 'previousValid', targetFractionDigits: 0 });
  assert.equal(unrepresentable.diagnostic, 'target_year_out_of_range');
});

test('rejects unsupported runtime policy and starts unresolved mappings independently', () => {
  const claim = '2025-10-05T02:30:00+10:00&Australia/Melbourne';
  const result = resolveWtc(claim, { authority, conflictAuthority: 'unexpected' as 'reference' });
  assert.equal(result.diagnostic, 'unsupported_policy');
  const first = resolveWtc(claim);
  const second = resolveWtc(claim);
  assert.deepEqual(first.zoneMapping, second.zoneMapping);
  assert.notEqual(first.zoneMapping?.candidates, second.zoneMapping?.candidates);
});


test('an instant-bearing gap shift applies overlap policy at the boundary', () => {
  const epoch = Date.parse('2025-01-01T00:00:00Z') / 1000;
  const selectedAuthority: WtcAuthority = {
    ...authority, zone: () => ({
      initialOffset: 0,
      transitions: [{ epoch, offset: 7200 }, { epoch: epoch + 3600, offset: 3600 }],
    }),
  };
  const claim = '2025-01-01T01:00:00&Example/Adjacent';
  const resolve = (disambiguation?: 'earlier' | 'later') => resolveWtc(claim, {
    authority: selectedAuthority, ...(disambiguation ? { disambiguation } : {}),
  });
  const preserve = resolve();
  assert.equal(preserve.zoneMapping?.cardinality, 'zero');
  assert.equal(materializeWtcGap(preserve, 'nextValid', 0, selectedAuthority).diagnostic, 'ambiguous_gap_boundary');
  assert.equal(materializeWtcGap(resolve('earlier'), 'nextValid', 0, selectedAuthority).value,
    '2025-01-01T02:00:00+02:00&Example/Adjacent');
  assert.equal(materializeWtcGap(resolve('later'), 'nextValid', 0, selectedAuthority).value,
    '2025-01-01T02:00:00+01:00&Example/Adjacent');
  assert.equal(materializeWtcGap({ ...preserve }, 'nextValid', 0, selectedAuthority).diagnostic,
    'confirmed_zone_gap_required');
});

test('UTC evidence uses exact fractional half-open bounds', () => {
  const cutoff = Date.parse('2025-01-01T12:00:00Z') / 1000 + 0.9;
  for (const [edge, expected] of [
    ['evidenceFrom', ['unresolved', 'selected']],
    ['evidenceUntilExclusive', ['selected', 'unresolved']],
  ] as const) {
    const cfg: WtcAuthority = { ...authority,
      zone: () => ({ initialOffset: 0, transitions: [], [edge]: cutoff }) };
    const actual = ['899999999', '900000000'].map(digits =>
      resolveWtc(`2025-01-01T12:00:00.${digits}Z&Etc/Test`, { authority: cfg }).disposition);
    assert.deepEqual(actual, expected);
  }
});

test('gap assessment retains the nearest boundary and reads structural transition fields', () => {
  class Transition {
    constructor(private readonly seconds: number, private readonly delta: number) {}
    get epoch() { return this.seconds; }
    get offset() { return this.delta; }
  }
  const epoch = Date.parse('2025-01-01T00:00:00Z') / 1000;
  const transitions = [new Transition(epoch, 7200), new Transition(epoch + 1800, 3600)];
  const cfg: WtcAuthority = { ...authority, zone: () => ({ initialOffset: 0, transitions }) };
  const prior = resolveWtc('2025-01-01T01:00:00&Test/Adjacent', { authority: cfg });
  assert.equal(prior.zoneMapping?.cardinality, 'zero');
  transitions.splice(0);
  assert.equal(materializeWtcGap(prior, 'nextValid', 0, cfg).value, '2025-01-01T01:30:00+01:00&Test/Adjacent');
});

test('gap-boundary coverage takes precedence over an unevidenced output offset', () => {
  const epoch = Date.parse('2025-01-01T00:00:00Z') / 1000;
  const cfg: WtcAuthority = { ...authority, zone: () => ({
    initialOffset: 30,
    transitions: [{ epoch, offset: 7200 }],
    evidenceFrom: epoch - 86400 + 1800,
  }) };
  const prior = resolveWtc('2025-01-01T01:00:00&Test/Coverage', { authority: cfg });
  assert.equal(prior.zoneMapping?.cardinality, 'zero');
  assert.equal(materializeWtcGap(prior, 'previousValid', 0, cfg).diagnostic, 'authority_outside_coverage');
});
