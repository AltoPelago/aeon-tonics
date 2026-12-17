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
}

export interface WtcAuthority {
  readonly identity: WtcAuthorityIdentity;
  readonly coverage: Readonly<{ from: string; untilExclusive: string }>;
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
interface Projection { readonly local: string; readonly offset: string; readonly zone: string }
interface Gap { readonly epoch: number; readonly before: number; readonly after: number; readonly zone: string }
type Disposition = 'selected' | 'preserved' | 'transformed' | 'null' | 'rejected' | 'unresolved';

const wtcProfile = 'aeon.wtc.zone-resolution.v1';

export interface WtcResolution {
  readonly claim: string;
  readonly profile: typeof wtcProfile;
  readonly profileStatus: ProfileStatus;
  readonly authorityAssessment: AuthorityAssessment;
  readonly zoneMapping: Readonly<{ cardinality: 'one' | 'many' | 'zero' | 'unresolved'; candidates: readonly Candidate[] }> | null;
  readonly offsetAgreement: 'matching' | 'nonmatching' | 'absent' | 'unknown' | 'notApplicable' | null;
  readonly disposition: Disposition;
  readonly selected: Candidate | null;
  readonly intrinsicInstant?: string | null;
  readonly projection?: Projection | null;
  readonly diagnostic?: string | null;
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

function project(rules: WtcZoneRules, epoch: number, digits: string, zone: string): Projection {
  const offset = offsetAt(rules, epoch);
  return { local: utc(epoch + offset, digits).slice(0, -1), offset: offsetText(offset), zone };
}

function mapLocal(rules: WtcZoneRules, local: number, digits: string, zone: string) {
  const offsets = new Set([rules.initialOffset]);
  for (const { offset } of rules.transitions) offsets.add(offset);
  const candidates = [...offsets].sort((a, b) => b - a)
    .filter(offset => offsetAt(rules, local - offset) === offset)
    .map(offset => candidate(local - offset, digits, offset));
  if (candidates.length > 0) return { candidates };
  let before = rules.initialOffset;
  for (const { epoch, offset: after } of rules.transitions) {
    if (local >= epoch + before && local < epoch + after) {
      return { candidates, gap: { epoch, before, after, zone } };
    }
    before = after;
  }
  return { candidates };
}

function covered(authority: WtcAuthority, date: string): boolean {
  return date >= authority.coverage.from && date < authority.coverage.untilExclusive;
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
  const isUtc = anchor === 'Z';
  if (isUtc && options.clockInterpretation !== undefined && options.clockInterpretation !== 'directUTC') {
    return reject(claim, 'unsupported_clock_realization');
  }
  const local = Number(gregorianEpochSecond(parsed.year, parsed.month, parsed.day, parsed.hour, parsed.minute, parsed.second));
  const numeric = anchor !== null && !isUtc && anchor !== '-00:00' ? offsetSeconds(anchor) : null;
  const intrinsic = isUtc ? local : numeric === null ? null : local - numeric;
  const unresolved: WtcResolution = {
    claim, profile: wtcProfile, profileStatus: 'admitted', authorityAssessment: 'unresolved',
    zoneMapping: isUtc ? null : { cardinality: 'unresolved', candidates: [] }, offsetAgreement: isUtc ? 'notApplicable' :
      anchor === null ? 'absent' : anchor === '-00:00' ? 'unknown' : null,
    intrinsicInstant: intrinsic === null ? null : utc(intrinsic, digits), disposition: 'unresolved',
    selected: null, projection: null,
  };
  const authority = options.authority;
  if (authority === undefined) return { ...unresolved, diagnostic: 'authority_unavailable' };
  if (!covered(authority, claim.slice(0, 10))) return { ...unresolved, diagnostic: 'authority_outside_coverage' };
  const rules = authority.zone(name);
  if (rules === undefined) return { ...unresolved, diagnostic: 'zone_unavailable' };
  const assessed: WtcResolution = {
    ...unresolved, authorityAssessment: 'confirmed', authority: Object.freeze({ ...authority.identity }),
    authorityCoverage: Object.freeze({ ...authority.coverage }), authoredZone: name,
    ...(rules.canonicalName === undefined ? {} : { canonicalZone: rules.canonicalName }),
  };
  if (isUtc) {
    return { ...assessed, disposition: 'selected', selected: candidate(local, digits, 0), projection: project(rules, local, digits, name) };
  }

  const mapping = mapLocal(rules, local, digits, name);
  const count = mapping.candidates.length;
  if (count === 0 && mapping.gap === undefined) return unresolved;
  const zoneMapping: NonNullable<WtcResolution['zoneMapping']> = {
    cardinality: count === 0 ? 'zero' : count === 1 ? 'one' : 'many', candidates: mapping.candidates,
  };
  const matched = anchor === null || numeric === null ? undefined : mapping.candidates.find(item => item.offset === anchor);
  const result: WtcResolution = {
    ...assessed, zoneMapping,
    offsetAgreement: numeric === null ? assessed.offsetAgreement : matched ? 'matching' : 'nonmatching',
    ...(mapping.gap === undefined ? {} : { gap: mapping.gap }),
  };
  if (matched) return { ...result, disposition: 'selected', selected: matched };

  const conflict = numeric !== null && intrinsic !== null;
  let decision = result;
  if (conflict) {
    const policy = options.conflictAuthority ?? 'reject';
    decision = { ...result, authorityAssessment: 'contradicted', effectiveConflictAuthority: policy };
    if (policy === 'reject') return { ...decision, disposition: 'rejected', diagnostic: 'offset_zone_conflict' };
    if (policy === 'preserve') return { ...decision, disposition: 'preserved' };
    if (policy === 'temporal') {
      const chosen = candidate(intrinsic, digits, numeric);
      return { ...decision, disposition: 'selected', selected: chosen, diagnostic: null,
        projection: covered(authority, chosen.instant.slice(0, 10)) ? project(rules, intrinsic, digits, name) : null };
    }
    decision = { ...decision, intrinsicDisposition: 'disregardedByReference' };
  }

  if (count === 0) {
    const policy = options.gapPolicy ?? 'preserveClaim';
    decision = { ...decision, effectiveGapPolicy: policy };
    if (policy === 'null') return { ...decision, disposition: 'null', diagnostic: 'zone_gap', nullDatatype: 'datetime' };
    if (policy === 'reject') return { ...decision, disposition: 'rejected', diagnostic: 'zone_gap' };
    if (policy === 'preserveClaim') return { ...decision, disposition: 'preserved' };
    const digits = options.targetFractionDigits;
    if (digits === undefined) return { ...decision, disposition: 'rejected', diagnostic: 'target_precision_required' };
    return { ...decision, ...materializeWtcGap(decision, policy, digits, authority) };
  }
  const overlap = options.disambiguation ?? 'preserve';
  if (count > 1) decision = { ...decision, effectiveDisambiguation: overlap };
  if (count > 1 && (overlap === 'preserve' || overlap === 'reject')) {
    return { ...decision, disposition: overlap === 'reject' ? 'rejected' : 'preserved' };
  }
  const selected = (overlap === 'later' ? mapping.candidates.at(-1) : mapping.candidates[0])!;
  return conflict
    ? { ...decision, disposition: 'transformed', selected, diagnostic: null, transformation: 'replaceIntrinsicInstant' }
    : { ...decision, disposition: 'selected', selected };
}

function sameAuthority(left: WtcAuthorityIdentity, right: WtcAuthorityIdentity): boolean {
  return left.id === right.id && left.release === right.release && left.sha256 === right.sha256;
}

export function materializeWtcGap(
  prior: WtcResolution | { readonly claim: string },
  policy: GapPolicy,
  digits: number,
  authority?: WtcAuthority,
): Readonly<{
  claim: string; disposition: Disposition; value?: string | null; diagnostic?: string;
  nullDatatype?: 'datetime'; effectivePolicy?: GapPolicy; losses?: readonly string[];
  targetFractionDigits?: number; resultAuthority?: string; authority?: WtcAuthorityIdentity;
}> {
  const { claim } = prior;
  if (!gapPolicies.includes(policy)) return { claim, disposition: 'rejected', diagnostic: 'unsupported_policy', value: null };
  if (!('zoneMapping' in prior) || prior.zoneMapping?.cardinality !== 'zero' || prior.gap === undefined ||
      prior.authority === undefined || (prior.authorityAssessment !== 'confirmed' && prior.intrinsicDisposition !== 'disregardedByReference')) {
    return { claim, disposition: 'rejected', diagnostic: 'confirmed_zone_gap_required', value: null };
  }
  if (authority === undefined || !sameAuthority(prior.authority, authority.identity) ||
      !covered(authority, claim.slice(0, 10))) {
    return { claim, disposition: 'rejected', diagnostic: 'authority_mismatch', value: null };
  }
  if (policy === 'reject') return { claim, disposition: 'rejected', diagnostic: 'zone_gap', authority: prior.authority };
  if (policy === 'null') return { claim, disposition: 'null', diagnostic: 'zone_gap', nullDatatype: 'datetime', authority: prior.authority };
  if (policy === 'preserveClaim') return { claim, disposition: 'preserved', value: claim, authority: prior.authority };
  if (!Number.isInteger(digits) || digits < 0 || digits > 9) {
    return { claim, disposition: 'rejected', diagnostic: 'unsupported_fraction_precision', value: null };
  }
  const { epoch, before, after, zone } = prior.gap;
  const previous = policy === 'previousValid';
  const offset = previous ? before : after;
  if (offset % 60 !== 0) return { claim, disposition: 'rejected', diagnostic: 'target_offset_precision_loss', value: null };
  const local = utc(epoch + offset - (previous ? 1 : 0), (previous ? '9' : '0').repeat(digits)).slice(0, -1);
  if (!representableLocal(local)) return { claim, disposition: 'rejected', diagnostic: 'target_year_out_of_range', value: null };
  return { claim, disposition: 'transformed', value: `${local}${offsetText(offset)}&${zone}`,
    effectivePolicy: policy, losses: ['civilCoordinate'], targetFractionDigits: digits,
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
        return refuse('unresolved_export');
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
