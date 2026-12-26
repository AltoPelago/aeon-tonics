import test from 'node:test';
import assert from 'node:assert/strict';
import * as lexer from '../../../../../aeon/implementations/typescript/packages/lexer/dist/index.js';
import * as core from '../../../../../aeon/implementations/typescript/packages/core/dist/index.js';
import * as aes from '../../../../../aeon/implementations/typescript/packages/aes/dist/index.js';
import * as canonical from '../../../../../aeon/implementations/typescript/packages/canonical/dist/index.js';
import { minimizeHeaderProse } from './header-prose.js';

const providers = { lexer, core, aes, canonical };

test('keeps host text, annotations, CRLF and the exact UTF-16 prose spelling', () => {
  const host = '\uFEFF#!/bin/aeon\r\n//! format:aeon.test.v1  \r\n//# Root\r\n';
  const prose = '>`  🌐  \r\n    Hello`\r\n';
  const source = host + ':aeon /# First #/ = { mode = |transport| } //? End\r\nx = ' + prose;
  const result = minimizeHeaderProse(source, providers);
  assert.equal(result.text, host + ':aeon /# First #/ ={mode=|transport|} //? End\r\nx=' + prose);
  assert.deepEqual(minimizeHeaderProse(result.text, providers), result);
});

test('preserves shorthand, declared and omitted types, empty text and declarations', () => {
  for (const [source, text] of [
    ['', ''],
    [':version = ^1.0\n:mode = |strict|\nx : prose = >` Hello`', ':version=^1.0\n:mode=|strict|\nx:prose=>` Hello`'],
    [':sku = "RN-42"\ny = ` text `', ':sku="RN-42"\ny=` text `'],
    ['xs = [ 1 , 2 ]', 'xs=[1,2]'],
  ] as const) {
    assert.equal(minimizeHeaderProse(source, providers).text, text);
  }
  assert.throws(() => minimizeHeaderProse(':mode = |strict|\nx = 1', providers), /UNTYPED_VALUE/);
});

test('rejects mismatching replay even when a provider accepts the rewritten syntax', () => {
  const drift = { canonicalizeHeaderProse: (text: string) => ({ ok: true as const, text }) };
  assert.throws(() => minimizeHeaderProse('x = 1', { ...providers, canonical: drift }), /changed/);
  let sequence = 0;
  const stream = { adaptTypeScriptAssignmentEventsToPortableAes: () => ({ events: [sequence++] }) };
  assert.throws(() => minimizeHeaderProse('x = 1', { ...providers, aes: stream }), /changed/);
});
