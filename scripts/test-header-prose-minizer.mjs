// Build with the selected sibling, then import only the installed package subpath.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (!process.env.AEON_ROOT) throw new Error('Set AEON_ROOT to the built candidate checkout');
const root = fileURLToPath(new URL('..', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'minizer-candidate-'));
try {
  const tonic = join(scratch, 'tonics');
  const minizer = join(tonic, 'packages/export/minizer');
  const cache = join(scratch, 'cache');
  symlinkSync(resolve(process.env.AEON_ROOT), join(scratch, 'aeon'), 'dir');
  for (const file of ['tsconfig.base.json', 'packages/export/minizer/src',
      'packages/export/minizer/package.json', 'packages/export/minizer/tsconfig.json']) {
    cpSync(join(root, file), join(tonic, file), { recursive: true });
  }
  execFileSync('npm', ['test'], { cwd: minizer, stdio: 'inherit' });
  const [archive] = JSON.parse(execFileSync('npm', ['pack', '--json', '--ignore-scripts', '--cache', cache,
    '--pack-destination', scratch], { cwd: minizer, encoding: 'utf8' }));
  writeFileSync(join(scratch, 'package.json'), '{"private":true}\n');
  execFileSync('npm', ['install', '--offline', '--cache', cache, '--ignore-scripts', '--no-audit',
    '--no-fund', join(scratch, archive.filename)], { cwd: scratch, stdio: 'inherit' });
  const module = join(scratch, 'installed.mjs');
  writeFileSync(module, "export * from '@aeon-tonics/minizer/header-prose';\n");
  const { minimizeHeaderProse } = await import(module);
  const [core, aes, lexer, canonical] = await Promise.all(['core', 'aes', 'lexer', 'canonical'].map(name =>
    import(join(scratch, 'aeon/implementations/typescript/packages', name, 'dist/index.js'))));
  const source = ':mode = |strict|\nbody : prose = >`  Hello  `';
  assert.equal(minimizeHeaderProse(source, { core, aes, lexer, canonical }).text,
    ':mode=|strict|\nbody:prose=>`  Hello  `');
  console.log('Installed minizer candidate passed');
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
