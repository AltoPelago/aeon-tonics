import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import {
  exportWtc, materializeWtcGap, resolveTemporalClaim, resolveWtc,
} from '../dist/index.js';
import { loadWtcFixtures } from './wtc-authorities.mjs';

function compare(expected, actual, field) {
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual) && expected.length === actual.length, field);
    expected.forEach((item, i) => compare(item, actual[i], `${field}[${i}]`));
  } else if (expected !== null && typeof expected === 'object') {
    assert.ok(actual !== null && typeof actual === 'object', field);
    for (const [key, value] of Object.entries(expected)) compare(value, actual[key], `${field}.${key}`);
  } else {
    assert.equal(actual, expected, field);
  }
}

function claimFacts(value) {
  const [reading, authoredZone = null] = value.split('&');
  return { authoredZone, authoredOffset: /(Z|[+-]\d\d:\d\d)$/.exec(reading)?.[1] ?? null };
}

function workspaceDistFingerprint(root) {
  const distFiles = [];
  function collect(directory) {
    for (const item of readdirSync(directory, { withFileTypes: true })) {
      const file = join(directory, item.name);
      if (item.isDirectory()) collect(file);
      else if (item.isFile() && /\.(?:[cm]?js|json|wasm)$/.test(item.name)) distFiles.push(file);
    }
  }
  for (const pkg of readdirSync(join(root, 'packages'), { withFileTypes: true })) {
    if (!pkg.isDirectory()) continue;
    const directory = join(root, 'packages', pkg.name, 'dist');
    try { collect(directory); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const digest = createHash('sha256');
  for (const file of distFiles.sort()) {
    const rel = relative(root, file).split(sep).join('/');
    const hash = createHash('sha256').update(readFileSync(file)).digest('hex');
    digest.update(JSON.stringify([rel, hash]) + '\n');
  }
  return { sha256: digest.digest('hex'), files: distFiles.length };
}

async function loadTransport(typescriptRoot, schemaPath) {
  if (!typescriptRoot && !schemaPath) return undefined;
  if (!typescriptRoot || !schemaPath) throw new Error('Transport requires both the TypeScript and GP schema paths');
  const bytes = readFileSync(schemaPath);
  const schemaSha256 = createHash('sha256').update(bytes).digest('hex');
  if (schemaSha256 !== 'fae69bce4d9a102a3c43ccdbf3a948a7353ae60b46c4b247067c900e63ac583e') {
    throw new Error('GP schema does not match the pinned specification revision');
  }
  const transportRoot = realpathSync(typescriptRoot);
  function open(name) {
    const entry = resolve(transportRoot, 'packages', name, 'dist/index.js');
    if (realpathSync(entry) !== entry) throw new Error(`Expected local built ${name} entry point`);
    return import(pathToFileURL(entry).href);
  }
  const artifacts = workspaceDistFingerprint(transportRoot);
  const [sdk, aeos] = await Promise.all([open('sdk'), open('aeos')]);
  const schema = aeos.parseSchemaSource(bytes.toString('utf8'));
  const git = args => execFileSync('git', args, { cwd: transportRoot, encoding: 'utf8' }).trim();
  const provenance = {
    checkoutHead: git(['rev-parse', 'HEAD']),
    checkoutDirty: git(['status', '--porcelain', '--untracked-files=normal']) !== '',
    workspaceDist: artifacts,
  };
  function checkTransport(channel, claim) {
    const { telex, records, compile } = sdk.aeonToTelex('value:wtc = ' + claim + '\n');
    assert.deepEqual(compile.errors, []);
    const [out] = records.filter(record => record.path === '$.value');
    assert.equal(out?.kind, 'WTCDateTimeLiteral');
    assert.equal(out?.datatype, 'wtc');
    assert.equal(out?.value, claim);
    if (channel === 'AEOS') {
      const result = aeos.validateTelex(telex, schema);
      assert.equal(result.ok, true, JSON.stringify(result.errors));
    } else {
      assert.equal(channel, 'AES');
    }
    const [returned] = sdk.readTelexChecked(telex).records.filter(record => record.path === '$.value');
    assert.equal(returned?.kind, 'WTCDateTimeLiteral');
    assert.equal(returned?.value, out.value);
    return { datatype: returned.datatype, payload: returned.value };
  }
  return { checkTransport, provenance, schemaSha256 };
}

const [root, typescriptRoot, schemaPath] = process.argv.slice(2);
if (!root || ![3, 5].includes(process.argv.length)) {
  process.stderr.write('Usage: node test/wtc-cts.mjs <aeonite-cts checkout> [<built AEON TypeScript root> <pinned GP schema>]\n');
  process.exitCode = 2;
} else {
  const fixtures = loadWtcFixtures(root);
  try {
    const { suite, authorities, leap, ctsCommit } = fixtures;
    const transport = await loadTransport(typescriptRoot, schemaPath);
    function run(row) {
      const { input, operation } = row;
      const { claim } = input;
      let lookups = 0;
      function authority(release = suite.defaults.authority) {
        const fixture = authorities.get(release);
        if (fixture === undefined) return undefined;
        return { identity: fixture.identity, coverage: input.authorityCoverage ?? suite.defaults.authorityCoverage,
          zone(name) { lookups += 1; return fixture.lookup(name); } };
      }
      function resolution(value = claim, selected = authority(input.authority)) {
        const result = resolveWtc(value, {
          authority: selected,
          clockInterpretation: input.clockInterpretation ?? suite.defaults.clockInterpretation,
          conflictAuthority: suite.defaults.conflictAuthority,
          disambiguation: suite.defaults.disambiguation,
          gapPolicy: suite.defaults.gapPolicy,
          ...input.trustedOverrides,
        });
        if (result.authorityAssessment !== 'unresolved') assert.deepEqual(result.authority, selected?.identity);
        assert.equal(result.claim, value);
        return result;
      }

      if (operation === 'resolve') {
        if (input.invoke === false) {
          const prior = resolveTemporalClaim(claim, { profile: input.profile });
          assert.equal(prior.claim, claim);
          return { profileStatus: prior.profileStatus, authorityAssessment: prior.authorityAssessment,
            zoneMapping: { cardinality: prior.mappingCardinality, candidates: prior.candidates },
            offsetAgreement: claimFacts(prior.claim).authoredOffset === '-00:00' ? 'unknown' : null,
            disposition: prior.mappingCardinality === 'unresolved' ? 'unresolved' : 'selected',
            selected: prior.candidates[0] ?? null, authorityLookups: lookups };
        }
        const result = resolution();
        return { ...result, authorityLookups: lookups };
      }
      if (operation === 'materialize') {
        const originAuthority = authority(input.authority);
        let prior;
        if (input.sourceProfile) {
          const { positiveTransitionEpochSeconds, coverageThrough, source: _source, ...ref } = leap;
          assert.equal(`${ref.id}@${ref.version}`, input.sourceAuthority);
          prior = resolveTemporalClaim(claim, { profile: input.sourceProfile,
            authorities: { leapSeconds: { ref, coverageThrough, positiveTransitionEpochSeconds: new Set(positiveTransitionEpochSeconds) } } });
          assert.equal(prior.authorityAssessment, 'contradicted');
          assert.equal(prior.mappingCardinality, 'zero');
          assert.deepEqual(prior.candidates, []);
          assert.deepEqual(prior.authorities, [ref]);
        } else {
          prior = resolution(claim, originAuthority);
        }
        const target = input.materializationAuthority === undefined ? originAuthority : authority(input.materializationAuthority);
        const result = materializeWtcGap(prior, input.gapPolicy, input.targetFractionDigits, target);
        assert.equal(result.claim, claim);
        if (!input.sourceProfile && target?.identity.release === originAuthority?.identity.release) {
          assert.deepEqual(result.authority, originAuthority?.identity);
        }
        return result;
      }
      if (operation === 'compare-authorities') {
        const results = input.authorities.map(release => {
          const result = resolution(claim, authority(release));
          return { release: result.authority?.release, selected: result.selected };
        });
        return { results, interpretationMismatch: new Set(results.map(item => JSON.stringify(item.selected))).size > 1 };
      }
      if (operation === 'compare-zones') {
        const offsets = stamp => input.zones.map(zone => resolution(`${stamp}&${zone}`).selected?.offset);
        const winterOffsets = offsets(input.winter);
        const summerOffsets = offsets(input.summer);
        const sameOffsetAtSample = new Set(winterOffsets).size === 1;
        return { winterOffsets, summerOffsets, sameOffsetAtSample,
          equivalent: new Set(summerOffsets).size > 1 || !sameOffsetAtSample ? false : undefined };
      }
      if (operation === 'transport') {
        return { ...transport.checkTransport(input.channel, claim), authorityLookups: lookups };
      }
      if (operation === 'export') {
        const result = exportWtc(resolution(), input);
        assert.equal(result.claim, claim);
        if (!result.outbound) return result;
        const outbound = JSON.parse(JSON.stringify(result.outbound));
        const envelope = JSON.parse(JSON.stringify(result.envelope));
        assert.equal(envelope.authoredClaim, claim);
        assert.deepEqual(envelope.authority, authority(input.authority).identity);
        return { ...result, value: outbound.value, retainedInEnvelope: Object.keys(envelope),
          targetFacts: { ...claimFacts(outbound.value), authority: outbound.authority ?? null } };
      }
      throw new Error(`Unknown CTS operation ${operation}`);
    }

    const results = suite.tests.map(row => {
      if (row.operation === 'transport' && transport === undefined) {
        return { id: row.id, status: 'unsupported', reason: `${row.input.channel} AEON build and GP schema were not supplied` };
      }
      try {
        compare(row.expected, run(row), row.id);
        return { id: row.id, status: 'pass' };
      } catch (error) {
        return { id: row.id, status: 'fail', detail: error.message };
      }
    });
    const counts = Object.fromEntries(['pass', 'fail', 'unsupported'].map(status =>
      [status, results.filter(result => result.status === status).length]));
    const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: import.meta.dirname, encoding: 'utf8' }).trim();
    const trackedChanges = execFileSync('git', ['status', '--porcelain', '--untracked-files=normal'],
      { cwd: import.meta.dirname, encoding: 'utf8' }).trim() !== '';
    console.log(JSON.stringify({ ctsCommit, implementationRevision: revision, dirty: trackedChanges,
      ...(transport === undefined ? {} : { transportArtifacts: transport.provenance, gpSchemaSha256: transport.schemaSha256 }),
      authorities: [...authorities.values()].map(authority => authority.identity),
      qualification: counts.fail || counts.unsupported ? 'incomplete' : 'candidate', counts, results }, null, 2));
    if (counts.fail) process.exitCode = 1;
  } finally {
    fixtures.close();
  }
}
