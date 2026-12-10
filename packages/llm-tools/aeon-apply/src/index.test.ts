import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { compile } from '../../../../../aeon/implementations/typescript/packages/core/dist/index.js';
import {
  applyAeonPatch,
  discoverAeonApplyTargets,
  formatAeonApplyText,
  planAeonApply,
} from './index.js';
import { createAesPatch, diffAeon } from '../../aes-diff/dist/index.js';

const before = [
  'aeon:mode = "strict"',
  'app:object = {',
  '  status:string = "draft"',
  '  count:number = 1',
  '}',
].join('\n');

const after = [
  'aeon:mode = "strict"',
  'app:object = {',
  '  status:string = "ready"',
  '  count:number = 1',
  '}',
].join('\n');

test('applyAeonPatch dry-runs an aes-diff patch against matching AEON source', () => {
  const patch = createAesPatch(diffAeon(before, after));
  const result = applyAeonPatch(before, patch, 'doc.aeon');

  assert.equal(result.applicable, true);
  assert.equal(result.applied, false);
  assert.equal(result.changed, true);
  assert.equal(result.diagnostics.length, 0);
  assert.match(result.output ?? '', /status:string="ready"/);
});

test('applyAeonPatch renders distinct native header and quoted body operations', () => {
  const original = 'aeon:header={mode:string="strict",profile:string="old"}\n"aeon:profile":string="body"';
  const updated = 'aeon:header={mode:string="strict",profile:string="new"}\n"aeon:profile":string="updated"';
  const patch = createAesPatch(diffAeon(original, updated));
  assert.deepEqual(patch.operations.map(({ path }) => path), ['$.<"aeon">.profile', '$.["aeon:profile"]']);

  const result = applyAeonPatch(original, patch);
  assert.equal(result.applicable, true);
  assert.equal(result.changed, true);
  assert.deepEqual(result.diagnostics, []);
  assert.ok(result.output);
  assert.deepEqual(compile(result.output).errors, []);
  assert.deepEqual(diffAeon(updated, result.output).changes, []);
});

test('applyAeonPatch keeps body reference targets before references during a header edit', () => {
  const original = 'aeon:profile="old"\nzBase={value=1}\naClone=~zBase.value\nbPointer=~>zBase.value';
  const updated = original.replace('"old"', '"new"');
  const patch = createAesPatch(diffAeon(original, updated, { pathFilters: ['$.<"aeon">.profile'] }));
  const result = applyAeonPatch(original, patch);
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.applicable, true);
  assert.equal(result.output, `${updated}\n`);
});

test('applyAeonPatch can reorder a new reference behind its target', () => {
  const original = 'aeon:profile="old"\nb=1\na=2';
  const updated = 'aeon:profile="new"\na=2\nb=~a';
  const result = applyAeonPatch(original, createAesPatch(diffAeon(original, updated)));
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.output, `${updated}\n`);
});

test('applyAeonPatch appends new body bindings in their authored order', () => {
  const original = 'aeon:profile="old"';
  const updated = 'aeon:profile="new"\nzBase=1\naCopy=~zBase';
  const result = applyAeonPatch(original, createAesPatch(diffAeon(original, updated)));
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.output, `${updated}\n`);
});

test('applyAeonPatch rebuilds headers for scoped descendant changes', () => {
  const original = 'aeon:header={meta={n=1}}\nbody=10';
  const updated = original.replace('n=1', 'n=2');
  const patch = createAesPatch(diffAeon(original, updated, { pathFilters: ['$.<"aeon">.meta.n'] }));
  assert.equal(patch.operations.length, 1);
  const result = applyAeonPatch(original, patch);
  assert.deepEqual(result.diagnostics, []);
  assert.equal(result.applicable, true);
  assert.equal(result.changed, true);
  assert.ok(result.output);
  assert.deepEqual(diffAeon(result.output, updated).changes, []);
});

test('applyAeonPatch adds double-digit indexes in full and scoped list patches', () => {
  const original = 'aeon:header={items=[0,1,2,3,4,5,6,7,8]}\nbody=10';
  const updated = original.replace('7,8', '7,8,9,10');
  for (const options of [{}, { pathFilters: ['$.<"aeon">.items[9]', '$.<"aeon">.items[10]'] }]) {
    const result = applyAeonPatch(original, createAesPatch(diffAeon(original, updated, options)));
    assert.deepEqual(result.diagnostics, []);
    assert.ok(result.output);
    assert.deepEqual(diffAeon(result.output, updated).changes, []);
  }
});

test('applyAeonPatch declines detached assignments before writing output', () => {
  const original = 'aeon:profile="old"\nbody=10';
  const updated = 'aeon:header={meta={n=2}}\nbody=10';
  const patch = createAesPatch(diffAeon(original, updated, { pathFilters: ['$.<"aeon">.meta.n'] }));
  const result = applyAeonPatch(original, patch);
  assert.equal(result.applicable, false);
  assert.equal(result.output, undefined);
  assert.equal(result.diagnostics[0]?.code, 'PATCH_NOT_APPLICABLE');
});

test('applyAeonPatch rejects stale targets conservatively', () => {
  const patch = createAesPatch(diffAeon(before, after));
  const stale = before.replace('"draft"', '"other"');
  const result = applyAeonPatch(stale, patch, 'doc.aeon');

  assert.equal(result.applicable, false);
  assert.equal(result.diagnostics.some((diagnostic) => diagnostic.code === 'PATCH_STALE_BASE'), true);
});

test('planAeonApply discovers targets and can write accepted patches', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'aeon-apply-'));
  const nested = join(dir, 'nested');
  await mkdir(nested);
  const one = join(dir, 'one.aeon');
  const two = join(nested, 'two.aeon');
  await writeFile(one, before, 'utf8');
  await writeFile(two, before, 'utf8');

  const patch = createAesPatch(diffAeon(before, after));
  const files = await discoverAeonApplyTargets([dir]);
  const result = await planAeonApply(patch, [dir], { write: true });

  assert.deepEqual(files, [one, two].sort());
  assert.equal(result.ok, true);
  assert.equal(result.write, true);
  assert.deepEqual(result.targets.map((target) => target.applied), [true, true]);
});

test('formatAeonApplyText renders target status and diagnostics', () => {
  const text = formatAeonApplyText({
    format: 'aeon.apply',
    version: 1,
    ok: false,
    write: false,
    targets: [{
      file: 'doc.aeon',
      applicable: false,
      applied: false,
      changed: false,
      diagnostics: [{ code: 'PATCH_STALE_BASE', message: 'stale', path: '$.app.status' }],
    }],
  });

  assert.match(text, /AEON apply: blocked; 1 targets; dry-run/);
  assert.match(text, /blocked doc\.aeon/);
  assert.match(text, /PATCH_STALE_BASE \$\.app\.status: stale/);
});
