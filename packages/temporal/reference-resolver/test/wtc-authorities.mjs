import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';

const releaseFiles = ['africa', 'antarctica', 'asia', 'australasia', 'europe',
  'northamerica', 'southamerica', 'etcetera', 'backward', 'version'];
// The draft catalogue uses 1971 and 2025, including projections at each
// year edge. Retain a guard interval on both sides of those test dates.
const compileRange = '@-31536000/@1830297600';
const ctsCommit = '0b923809b1f61b31835a747262655fe489f10ca9';
const manifestHash = '94d01e14eae34eb58102a25b2404d362aaeb234f3cc4afe69260cb281edd454f';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function readTzif(path) {
  const bytes = readFileSync(path);
  function header(position) {
    if (bytes.toString('ascii', position, position + 4) !== 'TZif') throw new Error('Invalid TZif header');
    return Array.from({ length: 6 }, (_, i) => bytes.readUInt32BE(position + 20 + i * 4));
  }
  const [gmt, standard, leaps, transitions, types, chars] = header(0);
  const next = 44 + 5 * transitions + 6 * types + chars + 8 * leaps + standard + gmt;
  const [, , , count, typeCount] = header(next);
  const block = next + 44;
  const selectors = block + count * 8;
  const offsets = Array.from({ length: typeCount }, (_, i) => bytes.readInt32BE(selectors + count + i * 6));
  const rules = Array.from({ length: count }, (_, i) => {
    const epoch = Number(bytes.readBigInt64BE(block + i * 8));
    const offset = offsets[bytes[selectors + i]];
    if (!Number.isSafeInteger(epoch) || offset === undefined) throw new Error('Unsupported TZif transition');
    return { epoch, offset };
  });
  return { initialOffset: offsets[0], transitions: rules };
}

export function loadWtcFixtures(ctsRoot, sunDial = false) {
  const root = resolve(ctsRoot, 'cts/wtc-zone-resolution/v1');
  function pinned(path, expected) {
    const bytes = readFileSync(join(root, path));
    if (digest(bytes) !== expected) throw new Error(`Invalid CTS fixture digest for ${path}`);
    return bytes;
  }
  const manifest = JSON.parse(sunDial
    ? pinned('wtc-zone-resolution-cts.v1.sun-dial.next.json', '16bf56d998207c11cb0dc76b2f794b3d3176ee994a7592ebda5309688283007c')
    : pinned('wtc-zone-resolution-cts.v1.next.json', manifestHash));
  const [suitePin] = manifest.suites;
  const suite = JSON.parse(pinned(suitePin.file, suitePin.content_sha256));
  const scratch = mkdtempSync(join(tmpdir(), 'tonics-wtc-cts-'));
  try {
    const authorities = new Map();
    for (const [release, pin] of Object.entries(suite.authorityInputs)) {
      const asset = manifest.assets.find(item => item.id === release);
      if (asset.content_sha256 !== pin.sha256) throw new Error(`Inconsistent authority pin for ${release}`);
      pinned(asset.file, pin.sha256);
      const directory = join(scratch, release);
      mkdirSync(directory);
      execFileSync('tar', ['-xzf', join(root, asset.file), ...releaseFiles], { cwd: directory });
      if (readFileSync(join(directory, 'version'), 'utf8').trim() !== release) throw new Error('Wrong tzdata release');
      const zoneinfo = join(directory, 'zoneinfo');
      execFileSync('zic', ['-b', 'fat', ...(sunDial ? [] : ['-r', compileRange]), '-d', zoneinfo, ...releaseFiles.slice(0, -1)], { cwd: directory });
      const realZoneinfo = realpathSync(zoneinfo);
      const aliases = new Map(releaseFiles.slice(0, -1).flatMap(file =>
        readFileSync(join(directory, file), 'utf8').split('\n').flatMap(line => {
          const [kind, target, alias] = line.trim().split(/\s+/);
          return kind === 'Link' ? [[alias, target]] : [];
        })));
      const cache = new Map();
      const lookup = name => {
        if (!/^[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+.-]+)*$/.test(name) || name.split('/').includes('..')) return undefined;
        if (cache.has(name)) return cache.get(name);
        let path;
        try { path = realpathSync(join(zoneinfo, name)); }
        catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
        if (!path.startsWith(realZoneinfo + sep)) return undefined;
        const data = { ...readTzif(path), canonicalName: aliases.get(name) };
        cache.set(name, data);
        return data;
      };
      authorities.set(release, { identity: { id: pin.id, release, sha256: pin.sha256 }, lookup });
    }
    const leapPin = manifest.assets.find(item => item.id === 'ietf:leap-seconds.list@2017-01-01-fixture');
    const leap = leapPin && JSON.parse(pinned(leapPin.file, leapPin.content_sha256));
    return { suite, authorities, leap, suiteSha256: suitePin.content_sha256,
      ctsCommit: sunDial ? 'f4d3fc8eaae1a7d1c34b208f1957d85f6e544c43' : ctsCommit, close: () => rmSync(scratch, { recursive: true, force: true }) };
  } catch (error) {
    rmSync(scratch, { recursive: true, force: true });
    throw error;
  }
}
