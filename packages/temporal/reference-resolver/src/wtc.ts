import { parseClaim, gregorianEpochSecond } from './claim.js';
import type { AuthorityAssessment, GapPolicy, ProfileStatus } from './index.js';

export interface WtcAuthorityIdentity {
  readonly id: string;
  readonly release: string;
  readonly sha256: string;
}

export interface WtcTransition {
  readonly epoch: number;
  readonly offset: number;
}

export interface WtcZoneRules {
  readonly initialOffset: number;
  readonly transitions: readonly WtcTransition[];
  readonly canonicalName?: string;
  readonly evidenceFrom?: number;
  readonly evidenceUntilExclusive?: number;
}

export interface WtcAuthority {
  readonly identity: WtcAuthorityIdentity;
  readonly coverage: Readonly<{ from: string; untilExclusive: string | null }>;
  zone(name: string): WtcZoneRules | undefined;
}

type ConflictPolicy = 'reject' | 'temporal' | 'reference' | 'preserve';
type OverlapPolicy = 'reject' | 'earlier' | 'later' | 'preserve';

export interface WtcOptions {
  readonly authority?: WtcAuthority;
  readonly clockInterpretation?: 'directUTC' | 'smear' | 'posixLike' | 'unknown';
  readonly conflictAuthority?: ConflictPolicy;
  readonly disambiguation?: OverlapPolicy;
  readonly gapPolicy?: GapPolicy;
  readonly targetFractionDigits?: number;
}

interface Candidate { readonly instant: string; readonly offset: string }
interface Selection extends Candidate { readonly origin: 'intrinsic' | 'zoneCandidate' }
interface Projection { readonly local: string; readonly offset: string; readonly zone: string }
interface Gap { readonly epoch: number; readonly before: number; readonly after: number; readonly zone: string }
type Disposition = 'selected' | 'preserved' | 'transformed' | 'null' | 'rejected' | 'unresolved';

const wtcProfile = 'aeon.wtc.zone-resolution.v1';

export interface WtcResolution {
  readonly claim: string;
  readonly profile: typeof wtcProfile;
  readonly profileStatus: ProfileStatus;
  readonly authorityAssessment: AuthorityAssessment;
  readonly zoneMapping: Readonly<{ cardinality: 'one' | 'many' | 'zero' | 'unresolved'; candidates: readonly Candidate[]; omittedOutOfRange?: number }> | null;
  readonly offsetAgreement: 'matching' | 'nonmatching' | 'absent' | 'unknown' | 'notApplicable' | null;
  readonly disposition: Disposition;
  readonly selected: Selection | null;
  readonly intrinsicInstant?: string | null;
  readonly projection?: Projection | null;
  readonly diagnostic?: string | null;
  readonly diagnosticScope?: 'projection';
  readonly authority?: WtcAuthorityIdentity;
  readonly authorityCoverage?: WtcAuthority['coverage'];
  readonly authoredZone?: string;
  readonly canonicalZone?: string;
  readonly gap?: Gap;
  readonly intrinsicDisposition?: 'disregardedByReference';
  readonly effectiveConflictAuthority?: ConflictPolicy;
  readonly effectiveGapPolicy?: GapPolicy;
  readonly effectiveDisambiguation?: OverlapPolicy;
  readonly transformation?: 'replaceIntrinsicInstant';
  readonly nullDatatype?: 'datetime';
  readonly value?: string | null;
  readonly losses?: readonly string[];
  readonly targetFractionDigits?: number;
}

const conflictPolicies = ['reject', 'temporal', 'reference', 'preserve'] as const;
const overlapPolicies = ['reject', 'earlier', 'later', 'preserve'] as const;
const gapPolicies = ['reject', 'null', 'previousValid', 'nextValid', 'preserveClaim'] as const;
type Shift = { coordinate: number; offset: number; disambiguation?: OverlapPolicy }
  | { coordinate: number; diagnostic: string };
type EvidenceBounds = { readonly evidenceFrom?: number | undefined; readonly evidenceUntilExclusive?: number | undefined };
type GapShifts = Readonly<{ previousValid: Shift; nextValid: Shift; bounds: EvidenceBounds }>;
const gapAssessments = new WeakMap<WtcResolution, GapShifts>();

function rememberGap(result: WtcResolution, shifts: GapShifts): WtcResolution {
  if (result.gap) Object.freeze(result.gap);
  if (result.zoneMapping) {
    Object.freeze(result.zoneMapping.candidates);
    Object.freeze(result.zoneMapping);
  }
  gapAssessments.set(result, shifts);
  return Object.freeze(result);
}


function offsetText(seconds: number): string {
  const magnitude = Math.abs(seconds);
  const pad = (number: number) => String(number).padStart(2, '0');
  const tail = magnitude % 60;
  return `${seconds < 0 ? '-' : '+'}${pad(Math.floor(magnitude / 3600))}:${pad(Math.floor(magnitude / 60) % 60)}${tail === 0 ? '' : ':' + pad(tail)}`;
}

function offsetSeconds(offset: string): number {
  return (offset.startsWith('-') ? -1 : 1)
    * (Number(offset.slice(1, 3)) * 3600 + Number(offset.slice(4, 6)) * 60);
}

function utc(epoch: number, digits: string): string {
  return new Date(epoch * 1000).toISOString().replace(/\.000Z$/, digits === '' ? 'Z' : `.${digits}Z`);
}

function offsetAt(rules: WtcZoneRules, epoch: number): number {
  let low = 0;
  let high = rules.transitions.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (rules.transitions[mid]!.epoch <= epoch) low = mid + 1;
    else high = mid;
  }
  return low === 0 ? rules.initialOffset : rules.transitions[low - 1]!.offset;
}

function candidate(epoch: number, digits: string, offset: number): Candidate {
  return { instant: utc(epoch, digits), offset: offsetText(offset) };
}

const minimumEpoch = Number(gregorianEpochSecond(1, 1, 1, 0, 0, 0));
const maximumEpoch = Number(gregorianEpochSecond(9999, 12, 31, 23, 59, 59));

function representable(epoch: number): boolean {
  return epoch >= minimumEpoch && epoch <= maximumEpoch;
}

function hasEvidence(rules: EvidenceBounds, epoch: number, digits: string, forCivil = false): boolean {
  const from = rules.evidenceFrom;
  const until = rules.evidenceUntilExclusive;
  if (from === undefined && until === undefined) return true;

  // Round a trusted endpoint upward to the next nanosecond, since queries
  // lie on that grid. Keep large whole seconds separate from the fraction.
  function boundary(value: number): bigint {
    const [mantissa, exponent = '0'] = String(value).split('e');
    const [whole, fraction = ''] = mantissa!.split('.');
    const coefficient = BigInt(whole! + fraction);
    const places = 9 + Number(exponent) - fraction.length;
    if (places >= 0) return coefficient * 10n ** BigInt(places);
    const divisor = 10n ** BigInt(-places);
    return coefficient / divisor + (coefficient % divisor > 0n ? 1n : 0n);
  }
  const second = 1_000_000_000n;
  const stamp = BigInt(epoch) * second + BigInt(digits.padEnd(9, '0'));
  const guard = forCivil ? 86400n * second : 0n;
  return (from === undefined || (Number.isFinite(from) && stamp - guard >= boundary(from))) &&
    (until === undefined || (Number.isFinite(until) && stamp + guard < boundary(until)));
}

function project(rules: WtcZoneRules, epoch: number, digits: string, zone: string) {
  if (!hasEvidence(rules, epoch, digits)) return { projection: null, diagnostic: 'authority_outside_coverage', diagnosticScope: 'projection' as const };
  const offset = offsetAt(rules, epoch);
  if (!representable(epoch + offset)) {
    return { projection: null, diagnostic: 'target_year_out_of_range', diagnosticScope: 'projection' as const };
  }
  return { projection: { local: utc(epoch + offset, digits).slice(0, -1), offset: offsetText(offset), zone } };
}

const reservedContexts = new Set(['local', 'UTC', 'TAI', 'UT1', 'TT', 'GPS']);
const geoComponent = '[+-]?[0-9]+(?:\\.[0-9]+)?';
const geographicContext = new RegExp(`^${geoComponent}/${geoComponent}(?:/${geoComponent})?$`);
const contextSyntax = /^[A-Za-z0-9_+.-]+(?:\/[A-Za-z0-9_+.-]+)*$/;

function candidateEpochs(rules: WtcZoneRules, local: number, offsets: readonly number[]) {
  return offsets.filter(offset => offsetAt(rules, local - offset) === offset)
    .map(offset => ({ epoch: local - offset, offset }));
}

function mapLocal(rules: WtcZoneRules, local: number, zone: string) {
  const uniqueOffsets = new Set([rules.initialOffset]);
  for (const { offset } of rules.transitions) uniqueOffsets.add(offset);
  const offsets = [...uniqueOffsets].sort((a, b) => b - a);
  const candidates = candidateEpochs(rules, local, offsets);
  if (candidates.length > 0) return { candidates, offsets };
  let before = rules.initialOffset;
  let gap: Gap | undefined;
  let previous = -Infinity;
  let next = Infinity;
  for (const { epoch, offset: after } of rules.transitions) {
    const end = epoch + before;
    const start = epoch + after;
    if (local >= end && local < start) gap ??= { epoch, before, after, zone };
    if (end <= local) previous = Math.max(previous, end - 1);
    if (start > local) next = Math.min(next, start);
    before = after;
  }
  return { candidates, offsets, gap, previous, next };
}

function assessShift(rules: WtcZoneRules, coordinate: number, offsets: readonly number[], overlap: OverlapPolicy): Shift {
  if (!representable(coordinate)) return { coordinate, diagnostic: 'target_year_out_of_range' };
  const candidates = candidateEpochs(rules, coordinate, offsets);
  if (candidates.length > 1 && (overlap === 'preserve' || overlap === 'reject')) {
    return { coordinate, diagnostic: 'ambiguous_gap_boundary' };
  }
  const selected = overlap === 'later' ? candidates.at(-1) : candidates[0];
  if (selected === undefined) return { coordinate, diagnostic: 'authority_outside_coverage' };
  if (!representable(selected.epoch)) return { coordinate, diagnostic: 'target_year_out_of_range' };
  return { coordinate, offset: selected.offset, ...(candidates.length > 1 ? { disambiguation: overlap } : {}) };
}

function covered(authority: WtcAuthority, date: string): boolean {
  return date >= authority.coverage.from && (authority.coverage.untilExclusive === null || date < authority.coverage.untilExclusive);
}

function reject(claim: string, diagnostic: string): WtcResolution {
  return { claim, profile: wtcProfile, profileStatus: 'rejected', authorityAssessment: 'unresolved', zoneMapping: null,
    offsetAgreement: null, disposition: 'rejected', selected: null, diagnostic };
}

/** Explicit named-zone operation. GP admission never calls this implicitly. */
export function resolveWtc(claim: string, options: WtcOptions = {}): WtcResolution {
  if ((options.conflictAuthority !== undefined && !conflictPolicies.includes(options.conflictAuthority)) ||
      (options.disambiguation !== undefined && !overlapPolicies.includes(options.disambiguation)) ||
      (options.gapPolicy !== undefined && !gapPolicies.includes(options.gapPolicy))) {
    return reject(claim, 'unsupported_policy');
  }
  const parsed = parseClaim(claim);
  if (parsed === null || parsed.context === null || /[\r\n]/.test(claim)) return reject(claim, 'malformed_wtc');
  if (parsed.minute === null || parsed.second === null) return reject(claim, 'incomplete_civil_fields');
  if (parsed.second === 60) return reject(claim, 'unsupported_second');
  if (parsed.fraction.length > 9) return reject(claim, 'unsupported_fraction_precision');
  const { anchor, context: name, fraction: digits } = parsed;
  const nonZone = reservedContexts.has(name) || name.startsWith('+/') || geographicContext.test(name);
  if (!contextSyntax.test(name) || (name.toLowerCase() === 'local' && name !== 'local')) return reject(claim, 'malformed_wtc');
  const isUtc = anchor === 'Z';
  if (isUtc && options.clockInterpretation !== undefined && options.clockInterpretation !== 'directUTC') {
    return reject(claim, 'unsupported_clock_realization');
  }
  const local = Number(gregorianEpochSecond(parsed.year, parsed.month, parsed.day, parsed.hour, parsed.minute, parsed.second));
  const numeric = anchor !== null && !isUtc && anchor !== '-00:00' ? offsetSeconds(anchor) : null;
  const intrinsic = isUtc ? local : numeric === null ? null : local - numeric;
  const overflow = intrinsic !== null && !representable(intrinsic);
  const unresolved: WtcResolution = {
    claim, profile: wtcProfile, profileStatus: 'admitted', authorityAssessment: 'unresolved',
    zoneMapping: isUtc ? null : { cardinality: 'unresolved', candidates: [] }, offsetAgreement: isUtc ? 'notApplicable' :
      anchor === null ? 'absent' : anchor === '-00:00' ? 'unknown' : null,
    intrinsicInstant: intrinsic === null || overflow ? null : utc(intrinsic, digits),
    disposition: overflow ? 'rejected' : 'unresolved',
    selected: null, projection: null,
  };
  const unavailable = (diagnostic: string): WtcResolution => ({
    ...unresolved, diagnostic: overflow ? 'target_year_out_of_range' : diagnostic,
  });
  if (nonZone) return unavailable('context_not_named_zone');
  const authority = options.authority;
  if (authority === undefined) return unavailable('authority_unavailable');
  if (!covered(authority, claim.slice(0, 10))) return unavailable('authority_outside_coverage');
  const rules = authority.zone(name);
  if (rules === undefined) return unavailable('zone_unavailable');
  if (!hasEvidence(rules, local, digits, !isUtc)) return unavailable('authority_outside_coverage');
  const assessed: WtcResolution = {
    ...unresolved, authorityAssessment: 'confirmed', authority: Object.freeze({ ...authority.identity }),
    authorityCoverage: Object.freeze({ ...authority.coverage }), authoredZone: name,
    ...(rules.canonicalName === undefined ? {} : { canonicalZone: rules.canonicalName }),
  };
  if (isUtc) {
    return { ...assessed, disposition: 'selected', selected: { ...candidate(local, digits, 0), origin: 'intrinsic' },
      ...project(rules, local, digits, name) };
  }

  const mapping = mapLocal(rules, local, name);
  const count = mapping.candidates.length;
  if (count === 0 && mapping.gap === undefined) return unavailable('authority_outside_coverage');
  const candidates = mapping.candidates.filter(item => representable(item.epoch))
    .map(item => candidate(item.epoch, digits, item.offset));
  const omittedOutOfRange = count - candidates.length;
  const zoneMapping: NonNullable<WtcResolution['zoneMapping']> = {
    cardinality: count === 0 ? 'zero' : count === 1 ? 'one' : 'many', candidates,
    ...(omittedOutOfRange ? { omittedOutOfRange } : {}),
  };
  const matched = numeric === null ? undefined : mapping.candidates.find(item => item.offset === numeric);
  const result: WtcResolution = {
    ...assessed, zoneMapping,
    ...(omittedOutOfRange ? { diagnostic: 'target_year_out_of_range' } : {}),
    offsetAgreement: numeric === null ? assessed.offsetAgreement : matched ? 'matching' : 'nonmatching',
    ...(mapping.gap === undefined ? {} : { gap: mapping.gap }),
  };
  if (overflow) return { ...result, authorityAssessment: matched ? 'confirmed' : 'contradicted',
    disposition: 'rejected', diagnostic: 'target_year_out_of_range' };
  if (matched) return { ...result, disposition: 'selected',
    selected: { ...candidate(matched.epoch, digits, matched.offset), origin: 'zoneCandidate' } };

  const conflict = numeric !== null && intrinsic !== null;
  let decision = result;
  if (conflict) {
    const policy = options.conflictAuthority ?? 'reject';
    decision = { ...result, authorityAssessment: 'contradicted', effectiveConflictAuthority: policy };
    if (policy === 'reject') return { ...decision, disposition: 'rejected', diagnostic: result.diagnostic ?? 'offset_zone_conflict' };
    if (policy === 'preserve') return { ...decision, disposition: 'preserved' };
    if (policy === 'temporal') {
      const chosen: Selection = { ...candidate(intrinsic, digits, numeric), origin: 'intrinsic' };
      return { ...decision, disposition: 'selected', selected: chosen, diagnostic: result.diagnostic ?? null,
        ...(covered(authority, chosen.instant.slice(0, 10)) ? project(rules, intrinsic, digits, name) : {}) };
    }
    decision = { ...decision, intrinsicDisposition: 'disregardedByReference' };
  }

  if (count === 0) {
    const policy = options.gapPolicy ?? 'preserveClaim';
    const overlap = options.disambiguation ?? 'preserve';
    const shifts = {
      previousValid: assessShift(rules, mapping.previous!, mapping.offsets, overlap),
      nextValid: assessShift(rules, mapping.next!, mapping.offsets, overlap),
      bounds: { evidenceFrom: rules.evidenceFrom, evidenceUntilExclusive: rules.evidenceUntilExclusive },
    };
    const finish = (value: WtcResolution) => rememberGap(value, shifts);
    decision = { ...decision, effectiveGapPolicy: policy };
    if (policy === 'null') return finish({ ...decision, disposition: 'null', diagnostic: 'zone_gap', nullDatatype: 'datetime' });
    if (policy === 'reject') return finish({ ...decision, disposition: 'rejected', diagnostic: 'zone_gap' });
    if (policy === 'preserveClaim') return finish({ ...decision, disposition: 'preserved' });
    const digits = options.targetFractionDigits;
    if (digits === undefined) return finish({ ...decision, disposition: 'rejected', diagnostic: 'target_precision_required' });
    return finish({ ...decision, ...materializeWtcGap(finish(decision), policy, digits, authority) });
  }
  const overlap = options.disambiguation ?? 'preserve';
  if (count > 1) decision = { ...decision, effectiveDisambiguation: overlap };
  if (count > 1 && (overlap === 'preserve' || overlap === 'reject')) {
    return { ...decision, disposition: overlap === 'reject' ? 'rejected' : 'preserved' };
  }
  const chosen = (overlap === 'later' ? mapping.candidates.at(-1) : mapping.candidates[0])!;
  if (!representable(chosen.epoch)) return { ...decision, disposition: 'rejected', diagnostic: 'target_year_out_of_range' };
  const selected: Selection = { ...candidate(chosen.epoch, digits, chosen.offset), origin: 'zoneCandidate' };
  return conflict
    ? { ...decision, disposition: 'transformed', selected, diagnostic: result.diagnostic ?? null, transformation: 'replaceIntrinsicInstant' }
    : { ...decision, disposition: 'selected', selected };
}

function sameAuthority(left: WtcAuthorityIdentity, right: WtcAuthorityIdentity): boolean {
  return left.id === right.id && left.release === right.release && left.sha256 === right.sha256;
}

export function materializeWtcGap(
  prior: WtcResolution | { readonly claim: string },
  policy: GapPolicy,
  digits: number | undefined,
  authority?: WtcAuthority,
): Readonly<{
  claim: string; disposition: Disposition; value?: string | null; diagnostic?: string;
  nullDatatype?: 'datetime'; effectivePolicy?: GapPolicy; losses?: readonly string[];
  targetFractionDigits?: number; resultAuthority?: string; authority?: WtcAuthorityIdentity;
  authorityCoverage?: WtcAuthority['coverage']; effectiveGapPolicy?: GapPolicy;
  effectiveConflictAuthority?: ConflictPolicy; effectiveDisambiguation?: OverlapPolicy;
  intrinsicDisposition?: 'disregardedByReference';
  intrinsicInstant?: string | null;
}> {
  const { claim } = prior;
  const refuse = (diagnostic: string) => ({ claim, disposition: 'rejected' as const, diagnostic, value: null });
  if (!gapPolicies.includes(policy)) return refuse('unsupported_policy');
  const evidence = 'zoneMapping' in prior ? gapAssessments.get(prior) : undefined;
  if (evidence === undefined || !('zoneMapping' in prior) || prior.gap === undefined ||
      prior.authority === undefined || prior.authorityCoverage === undefined ||
      (prior.authorityAssessment !== 'confirmed' && prior.intrinsicDisposition !== 'disregardedByReference')) {
    return refuse('confirmed_zone_gap_required');
  }
  if (authority === undefined || !sameAuthority(prior.authority, authority.identity)) {
    return refuse('authority_mismatch');
  }
  if (prior.authorityCoverage.from !== authority.coverage.from ||
      prior.authorityCoverage.untilExclusive !== authority.coverage.untilExclusive) {
    return refuse('assessment_context_mismatch');
  }
  const bound = { claim, authority: prior.authority, authorityCoverage: prior.authorityCoverage,
    effectiveGapPolicy: policy, ...(prior.intrinsicDisposition === 'disregardedByReference'
      ? { intrinsicDisposition: prior.intrinsicDisposition, effectiveConflictAuthority: 'reference' as const,
          intrinsicInstant: prior.intrinsicInstant ?? null }
      : {}) };
  if (policy === 'reject') return { ...bound, disposition: 'rejected', diagnostic: 'zone_gap' };
  if (policy === 'null') return { ...bound, disposition: 'null', diagnostic: 'zone_gap', nullDatatype: 'datetime' };
  if (policy === 'preserveClaim') return { ...bound, disposition: 'preserved', value: claim };
  const refuseBound = (diagnostic: string) => ({ ...bound, ...refuse(diagnostic) });
  if (typeof digits !== 'number' || !Number.isInteger(digits) || digits < 0 || digits > 9) {
    return refuseBound('unsupported_fraction_precision');
  }
  const previous = policy === 'previousValid';
  const shift = evidence[policy];
  const { coordinate } = shift;
  const fraction = (previous ? '9' : '0').repeat(digits);
  if (representable(coordinate) && !hasEvidence(evidence.bounds, coordinate, fraction, true)) {
    return refuseBound('authority_outside_coverage');
  }
  if ('diagnostic' in shift) return refuseBound(shift.diagnostic);
  const { offset, disambiguation } = shift;
  if (offset % 60 !== 0) return refuseBound('target_offset_precision_loss');
  const { zone } = prior.gap;
  const local = utc(coordinate, fraction).slice(0, -1);
  return { ...bound, disposition: 'transformed', value: `${local}${offsetText(offset)}&${zone}`,
    effectivePolicy: policy, losses: ['civilCoordinate'], targetFractionDigits: digits,
    ...(disambiguation ? { effectiveDisambiguation: disambiguation } : {}),
    resultAuthority: authority.identity.release, authority: prior.authority };
}

function representableLocal(local: string): boolean {
  return /^[0-9]{4}-/.test(local) && !local.startsWith('0000-');
}

const exportTargets = ['preserve', 'drop-offset', 'drop-zone', 'drop-provenance', 'resolved-wtc'] as const;
export type WtcExportTarget = typeof exportTargets[number];

export function exportWtc(
  resolution: WtcResolution,
  options: { readonly target: WtcExportTarget; readonly allowLossyExport?: boolean; readonly targetFractionDigits?: number },
) {
  const claim = resolution.claim;
  const parsed = parseClaim(claim);
  const authority = resolution.authority;
  const refuse = (diagnostic: string) => ({ claim, disposition: 'rejected' as const, value: null, diagnostic });
  if (parsed === null || parsed.context === null || authority === undefined) return refuse('unresolved_export');
  const loss = { 'drop-offset': 'authoredOffset', 'drop-zone': 'authoredZone', 'drop-provenance': 'authorityProvenance' } as const;
  const target = options.target;
  if (!exportTargets.includes(target)) return refuse('unsupported_policy');
  const maximumDigits = options.targetFractionDigits;
  if (maximumDigits !== undefined && (!Number.isInteger(maximumDigits) || maximumDigits < 0 || maximumDigits > 9)) {
    return refuse('unsupported_fraction_precision');
  }
  const dropsOffset = target === 'drop-offset' && parsed.anchor !== null;
  const lossKind = target === 'drop-zone' || target === 'drop-provenance' || dropsOffset
    ? loss[target as keyof typeof loss] : undefined;
  if (lossKind !== undefined && !options.allowLossyExport) return refuse('loss_not_authorized');
  let value = claim;
  if (dropsOffset && parsed.anchor !== null) {
    value = claim.slice(0, claim.indexOf('&') - parsed.anchor.length) + '&' + parsed.context;
  } else if (target === 'drop-zone') {
    value = claim.slice(0, claim.indexOf('&'));
  } else if (target === 'resolved-wtc') {
    if (resolution.disposition === 'transformed' && resolution.gap && resolution.value) {
      value = resolution.value;
    } else {
      const selected = resolution.selected;
      if (selected === null) return refuse('unresolved_export');
      const projection = resolution.projection;
      if (!projection && (parsed.anchor === 'Z' || resolution.effectiveConflictAuthority === 'temporal')) {
        return refuse(resolution.diagnosticScope === 'projection' && resolution.diagnostic
          ? resolution.diagnostic : 'unresolved_export');
      }
      const offset = projection?.offset ?? selected.offset;
      if (offset.length !== 6) return refuse('target_offset_precision_loss');
      const local = projection?.local ??
        utc(Math.floor(Date.parse(selected.instant) / 1000) + offsetSeconds(offset), parsed.fraction).slice(0, -1);
      if (!representableLocal(local)) return refuse('target_year_out_of_range');
      value = local + offset + '&' + parsed.context;
    }
  }
  const outboundClaim = parseClaim(value);
  if (outboundClaim === null) return refuse('unrepresentable_export');
  if (maximumDigits !== undefined && outboundClaim.fraction.length > maximumDigits) {
    return refuse('target_precision_loss');
  }
  const losses = target === 'resolved-wtc' ? [...(resolution.losses ?? [])] :
    lossKind === undefined ? [] : [lossKind];
  const transformed = losses.length > 0 || value !== claim;
  const disposition = transformed ? 'transformed' : 'preserved';
  return { claim, disposition, value, losses, reportedExact: !transformed,
    outbound: { value, ...(target === 'drop-provenance' ? {} : { authority }) },
    envelope: { authoredClaim: claim, authority } };
}
