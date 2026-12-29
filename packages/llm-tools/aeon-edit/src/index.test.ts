import test from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../../../../aeon/implementations/typescript/packages/core/dist/index.js';
import {
  type AeonEditBatchOperation,
  type AeonEditBatchPlan,
  applyAeonEditBatch,
  appendAeonEditValue,
  deleteAeonEditAttribute,
  deleteAeonEditAttributeAnnotation,
  deleteAeonEditNodeAttribute,
  deleteAeonEditNodeAttributeAnnotation,
  deleteAeonEditValue,
  exportAeonEditAes,
  exportAeonEditTelex,
  getAeonEditAttribute,
  getAeonEditAttributeAnnotation,
  getAeonEditNodeAttribute,
  getAeonEditNodeAttributeAnnotation,
  getAeonEditValue,
  inspectAeonEditPath,
  insertAeonEditValue,
  listAeonEditPaths,
  parseAeonEditPath,
  planAeonEditAttributeAnnotationSet,
  planAeonEditAttributeSet,
  planAeonEditNodeAttributeAnnotationSet,
  planAeonEditNodeAttributeSet,
  planAeonEditSet,
  preflightAeonEditBatch,
  setAeonEditAttribute,
  setAeonEditAttributeAnnotation,
  setAeonEditNodeAttribute,
  setAeonEditNodeAttributeAnnotation,
  setAeonEditValue,
} from './index.js';

const source = [
  'aeon:mode = "strict"',
  'app:object = {',
  '  name:string = "Aeon"',
  '  count:number = 1',
  '}',
  'items:list = [1, 2]',
].join('\n');

test('parses CLI paths into Titonic path segments', () => {
  assert.deepEqual(parseAeonEditPath('$.app.name'), ['app', 'name']);
  assert.deepEqual(parseAeonEditPath('$.items[1]'), ['items', 1]);
  assert.deepEqual(parseAeonEditPath('$."quoted key"'), ['quoted key']);
  assert.deepEqual(parseAeonEditPath('$.[' + JSON.stringify('quoted key') + ']'), ['quoted key']);
});

test('gets values through Titonic', () => {
  const result = getAeonEditValue(source, '$.app.name');

  assert.deepEqual(result, {
    ok: true,
    command: 'get',
    path: '$.app.name',
    value: 'Aeon',
  });
});

test('gets quoted members through canonical portable path spelling', () => {
  const result = getAeonEditValue('aeon:mode = "strict"\n"quoted key":string = "value"', '$.[' + JSON.stringify('quoted key') + ']');

  assert.equal(result.value, 'value');
});

test('sets values from AEON snippets and exports edited AEON', () => {
  const result = setAeonEditValue(source, '$.app.count', '2');

  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.match(result.output?.text ?? '', /count:number=2/);
});

test('setting a body value preserves mode and profile after recompiling', () => {
  const source = 'aeon:mode = "strict"\naeon:profile = "demo"\ntitle:string = "Before"';
  const result = setAeonEditValue(source, '$.title', '"After"');
  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.ok(result.output?.text);
  const replay = compile(result.output.text);
  assert.deepEqual(replay.errors, []);
  const stringValue = (value: (typeof replay.events)[number]['value'] | undefined) =>
    value?.type === 'StringLiteral' ? value.value : undefined;
  assert.equal(stringValue(replay.header?.fields.get('mode')), 'strict');
  assert.equal(stringValue(replay.header?.fields.get('profile')), 'demo');
  assert.equal(stringValue(replay.events.find((event) => event.sourcePlane === 'body' && event.key === 'title')?.value), 'After');
});

test('sets new values without losing portable parent translation', () => {
  const objectResult = setAeonEditValue(source, '$.app.enabled', 'true');
  const nodeResult = setAeonEditValue(
    'aeon:mode = "strict"\n<panel:node("hello")>',
    '$.panel[1]',
    '"tail"',
  );

  assert.match(objectResult.output?.text ?? '', /enabled:boolean=true/);
  assert.match(nodeResult.output?.text ?? '', /<panel:node\("hello","tail"\)>/);
});

test('preserves structural identities while editing values', () => {
  const identifiedSource = String.raw`aeon:mode = "strict"
app\APP\:object = { count\COUNT\:number = 1 }
<panel\HEAD\>`;
  const result = setAeonEditValue(identifiedSource, '$.app.count', '2');
  const output = result.output?.text ?? '';

  assert.match(output, /app\\APP\\:object/);
  assert.match(output, /count\\COUNT\\:number=2/);
  assert.match(output, /<panel\\HEAD\\>/);
});

test('deletes values and exports edited AEON', () => {
  const result = deleteAeonEditValue(source, '$.app.name');

  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.doesNotMatch(result.output?.text ?? '', /name:string/);
});

test('appends values to lists and exports edited AEON', () => {
  const result = appendAeonEditValue(source, '$.items', '3');

  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.match(result.output?.text ?? '', /items:list=\[1,2,3\]/);
});

test('inserts values into lists and exports edited AEON', () => {
  const result = insertAeonEditValue(source, '$.items[1]', '9');

  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.match(result.output?.text ?? '', /items:list=\[1,9,2\]/);
});

test('applies batch operations in one document mutation cycle', () => {
  const result = applyAeonEditBatch([
    'aeon:mode = "strict"',
    'app@{owner:string="core"}:object = {',
    '  name:string = "Aeon"',
    '  count:number = 1',
    '}',
    'items:list = [1]',
    '<panel@{id:string="hero"}:node>',
  ].join('\n'), [
    { command: 'set', path: '$.app.count', value: '2' },
    { command: 'append', path: '$.items', value: '3' },
    { command: 'attr.set', path: '$.app', key: 'owner', value: '"tools"' },
    { command: 'node-attr.set', path: '$.panel', key: 'id', value: '"main"' },
  ]);
  const operationResults = result.value as readonly { readonly changed: boolean }[];

  assert.equal(result.changed, true);
  assert.equal(operationResults.every((operation) => operation.changed), true);
  assert.match(result.output?.text ?? '', /count:number=2/);
  assert.match(result.output?.text ?? '', /items:list=\[1,3\]/);
  assert.match(result.output?.text ?? '', /owner:string="tools"/);
  assert.match(result.output?.text ?? '', /id:string="main"/);
});

test('preflights batch operations before mutation', () => {
  const result = preflightAeonEditBatch(source, [
    { command: 'set', path: '$.missing', value: '2' },
    { command: 'append', path: '$.app', value: '3' },
    { command: 'delete', path: '$.alreadyMissing' },
  ]);

  assert.equal(result.ok, false);
  assert.deepEqual(result.diagnostics.map((diagnostic) => diagnostic.code), [
    'PATH_NOT_FOUND',
    'TARGET_NOT_LIST',
    'DELETE_NOOP',
  ]);
  assert.deepEqual(result.diagnostics.map((diagnostic) => diagnostic.severity), [
    'error',
    'error',
    'warning',
  ]);
});

test('batch reports warning-only no-op deletes without failing preflight', () => {
  const result = applyAeonEditBatch(source, [
    { command: 'delete', path: '$.missing' },
  ]);

  assert.equal(result.ok, true);
  assert.equal(result.changed, false);
  assert.equal(result.preflight?.ok, true);
  assert.equal(result.preflight?.diagnostics[0]?.code, 'DELETE_NOOP');
  assert.equal((result.value as readonly { readonly changed: boolean }[])[0]?.changed, false);
});

test('batch optimistic value guards block stale edits', () => {
  const result = applyAeonEditBatch(source, [
    { command: 'set', path: '$.app.count', value: '2', expect: '3' },
  ]);

  assert.equal(result.ok, false);
  assert.equal(result.preflight?.diagnostics[0]?.code, 'EXPECTATION_MISMATCH');
  assert.equal(result.output, undefined);
});

test('batch optimistic metadata guards allow matching edits', () => {
  const withMetadata = [
    'aeon:mode = "strict"',
    'app@{owner@{source:string="seed"}:string="core"}:object = {',
    '  name:string = "Aeon"',
    '}',
  ].join('\n');
  const result = applyAeonEditBatch(withMetadata, [
    {
      command: 'attr-annotation.set',
      path: '$.app',
      key: 'owner',
      annotationKey: 'source',
      value: '"ui"',
      expectAttribute: '"core"',
      expectAnnotation: '"seed"',
    },
  ]);

  assert.equal(result.ok, true);
  assert.match(result.output?.text ?? '', /source:string="ui"/);
});

test('batch optimistic metadata guards block stale metadata edits', () => {
  const withMetadata = [
    'aeon:mode = "strict"',
    'app@{owner:string="core"}:object = {',
    '  name:string = "Aeon"',
    '}',
  ].join('\n');
  const result = applyAeonEditBatch(withMetadata, [
    { command: 'attr.set', path: '$.app', key: 'owner', value: '"tools"', expectAttribute: '"wrong"' },
  ]);

  assert.equal(result.ok, false);
  assert.equal(result.preflight?.diagnostics[0]?.code, 'EXPECTATION_MISMATCH');
});

test('plans guarded set operations from current document values', () => {
  const result = planAeonEditSet(source, '$.app.count', '2');
  const plan = result.value as { readonly operations: readonly { readonly command: string; readonly expect?: string; readonly value?: string }[] };

  assert.equal(result.ok, true);
  assert.equal(plan.operations[0]?.command, 'set');
  assert.equal(plan.operations[0]?.expect, '1');
  assert.equal(plan.operations[0]?.value, '2');
});

test('plans guarded binding attribute set operations', () => {
  const withMetadata = [
    'aeon:mode = "strict"',
    'app@{owner:string="core"}:object = {',
    '  name:string = "Aeon"',
    '}',
  ].join('\n');
  const result = planAeonEditAttributeSet(withMetadata, '$.app', 'owner', '"tools"');
  const plan = result.value as { readonly operations: readonly { readonly command: string; readonly expectAttribute?: string; readonly value?: string }[] };

  assert.equal(plan.operations[0]?.command, 'attr.set');
  assert.equal(plan.operations[0]?.expectAttribute, '"core"');
  assert.equal(plan.operations[0]?.value, '"tools"');
});

test('symbolic attribute guard snippets retain the original literal spelling', () => {
  const withMetadata = String.raw`aeon:mode="strict"
app@{owner:symbol=|core\|tools|}:object={name:string="Aeon"}`;
  const result = planAeonEditAttributeSet(withMetadata, '$.app', 'owner', '"new"');
  const plan = result.value as {readonly operations: readonly {readonly expectAttribute?: string}[]};
  assert.equal(plan.operations[0]?.expectAttribute, String.raw`|core\|tools|`);
});

test('plans guarded node attribute set operations', () => {
  const withNode = [
    'aeon:mode = "strict"',
    '<panel@{id:string="hero"}:node>',
  ].join('\n');
  const result = planAeonEditNodeAttributeSet(withNode, '$.panel', 'id', '"main"');
  const plan = result.value as { readonly operations: readonly { readonly command: string; readonly expectAttribute?: string; readonly value?: string }[] };

  assert.equal(plan.operations[0]?.command, 'node-attr.set');
  assert.equal(plan.operations[0]?.expectAttribute, '"hero"');
  assert.equal(plan.operations[0]?.value, '"main"');
});

test('plans guarded binding attribute annotation set operations', () => {
  const withMetadata = [
    'aeon:mode = "strict"',
    'app@{owner@{source:string="seed"}:string="core"}:object = {',
    '  name:string = "Aeon"',
    '}',
  ].join('\n');
  const result = planAeonEditAttributeAnnotationSet(withMetadata, '$.app', 'owner', 'source', '"ui"');
  const plan = result.value as { readonly operations: readonly { readonly command: string; readonly expectAttribute?: string; readonly expectAnnotation?: string; readonly value?: string }[] };

  assert.equal(plan.operations[0]?.command, 'attr-annotation.set');
  assert.equal(plan.operations[0]?.expectAttribute, '"core"');
  assert.equal(plan.operations[0]?.expectAnnotation, '"seed"');
  assert.equal(plan.operations[0]?.value, '"ui"');
});

test('plans guarded node attribute annotation set operations', () => {
  const withNode = [
    'aeon:mode = "strict"',
    '<panel@{id@{source:string="seed"}:string="hero"}:node>',
  ].join('\n');
  const result = planAeonEditNodeAttributeAnnotationSet(withNode, '$.panel', 'id', 'source', '"ui"');
  const plan = result.value as { readonly operations: readonly { readonly command: string; readonly expectAttribute?: string; readonly expectAnnotation?: string; readonly value?: string }[] };

  assert.equal(plan.operations[0]?.command, 'node-attr-annotation.set');
  assert.equal(plan.operations[0]?.expectAttribute, '"hero"');
  assert.equal(plan.operations[0]?.expectAnnotation, '"seed"');
  assert.equal(plan.operations[0]?.value, '"ui"');
});

test('exports AES events', () => {
  const result = exportAeonEditAes(source);
  const events = result.output?.events as readonly unknown[];

  assert.equal(result.ok, true);
  assert.equal(result.output?.format, 'aes');
  assert.equal(result.output?.contract, 'aeon.typescript.assignment-events.v0');
  assert.equal(events.length > 0, true);
});

test('exports complete portable Telex with headers opt-in', () => {
  const withProfile = 'aeon:mode="strict"\naeon:profile="demo"\n"aeon:profile":string="body"';
  const body = exportAeonEditTelex(withProfile);
  const document = exportAeonEditTelex(withProfile, true);

  assert.equal(body.output?.format, 'telex');
  assert.match(body.output?.text ?? '', /^telex\.aes=1$/m);
  assert.match(body.output?.text ?? '', /^path=\$\.\["aeon:profile"\]$/m);
  assert.doesNotMatch(body.output?.text ?? '', /^header=/m);
  assert.match(document.output?.text ?? '', /^projection=aeon\.document\.v1$/m);
  assert.match(document.output?.text ?? '', /^header=\$\.mode$/m);
  assert.match(document.output?.text ?? '', /^header=\$\.profile$/m);
  assert.match(document.output?.text ?? '', /^path=\$\.\["aeon:profile"\]$/m);
});

test('inspects a path with value and metadata summary', () => {
  const withMetadata = [
    'aeon:mode = "strict"',
    'app@{owner:string="core"}:object = {',
    '  name:string = "Aeon"',
    '}',
  ].join('\n');

  const result = inspectAeonEditPath(withMetadata, '$.app');
  const inspection = result.value as {
    readonly kind: string;
    readonly datatype?: string;
    readonly attributes: readonly { readonly key: string }[];
    readonly children: readonly string[];
  };

  assert.equal(inspection.kind, 'object');
  assert.equal(inspection.datatype, 'object');
  assert.deepEqual(inspection.attributes.map((attribute) => attribute.key), ['owner']);
  assert.deepEqual(inspection.children, ['$.app.name']);
});

test('lists reusable edit paths including node children', () => {
  const withNode = [
    'aeon:mode = "strict"',
    '<panel@{id:string="hero"}:node("hello", <br:node>)>',
  ].join('\n');

  const result = listAeonEditPaths(withNode);
  const entries = result.value as readonly {
    readonly path: string;
    readonly kind: string;
    readonly nodeAttributes?: readonly string[];
  }[];

  assert.equal(entries.some((entry) => entry.path === '$.panel' && entry.kind === 'node'), true);
  assert.equal(entries.some((entry) => entry.path === '$.panel' && entry.kind === 'node' && entry.nodeAttributes?.includes('id')), true);
  assert.equal(entries.some((entry) => entry.path === '$.panel[0]' && entry.kind === 'string'), true);
  assert.equal(entries.some((entry) => entry.path === '$.panel[1]' && entry.kind === 'node'), true);
  assert.equal(entries.some((entry) => entry.path === '$.panel[1][0]'), false);
});

test('edits node content through portable event paths', () => {
  const withNode = [
    'aeon:mode = "strict"',
    '<panel:node("hello", <br:node>)>',
  ].join('\n');

  assert.equal(getAeonEditValue(withNode, '$.panel[0]').value, 'hello');
  const result = setAeonEditValue(withNode, '$.panel[0]', '"welcome"');
  assert.match(result.output?.text ?? '', /<panel:node\("welcome",<br:node>\)>/);
});

test('node metadata preflight uses the node occurrence', () => {
  const source = 'aeon:mode="strict"\n<panel@{id:string="hero"}:node("child")>';
  const valid = preflightAeonEditBatch(source, [
    { command: 'node-attr.set', path: '$.panel', key: 'id', value: '"main"' },
  ]);
  const child = preflightAeonEditBatch(source, [
    { command: 'node-attr.set', path: '$.panel[0]', key: 'id', value: '"main"' },
  ]);
  assert.equal(valid.ok, true);
  assert.equal(child.ok, false);
  assert.equal(child.diagnostics[0]?.code, 'TARGET_NOT_NODE');
});

test('gets, sets, and deletes binding attributes', () => {
  const withAttribute = [
    'aeon:mode = "strict"',
    'app@{owner:string="core"}:object = {',
    '  name:string = "Aeon"',
    '}',
  ].join('\n');

  const read = getAeonEditAttribute(withAttribute, '$.app', 'owner');
  assert.equal((read.value as { readonly value?: { readonly value?: string } }).value?.value, 'core');

  const set = setAeonEditAttribute(withAttribute, '$.app', 'owner', '"tools"');
  assert.match(set.output?.text ?? '', /owner:string="tools"/);

  const deleted = deleteAeonEditAttribute(withAttribute, '$.app', 'owner');
  assert.equal(deleted.changed, true);
  assert.doesNotMatch(deleted.output?.text ?? '', /owner:string/);
});

test('gets, sets, and deletes nested binding attribute annotations', () => {
  const withAnnotation = [
    'aeon:mode = "strict"',
    'app@{owner@{source:string="seed"}:string="core"}:object = {',
    '  name:string = "Aeon"',
    '}',
  ].join('\n');

  const read = getAeonEditAttributeAnnotation(withAnnotation, '$.app', 'owner', 'source');
  assert.equal((read.value as { readonly value?: { readonly value?: string } }).value?.value, 'seed');

  const set = setAeonEditAttributeAnnotation(withAnnotation, '$.app', 'owner', 'source', '"ui"');
  assert.match(set.output?.text ?? '', /source:string="ui"/);

  const deleted = deleteAeonEditAttributeAnnotation(withAnnotation, '$.app', 'owner', 'source');
  assert.equal(deleted.changed, true);
  assert.doesNotMatch(deleted.output?.text ?? '', /source:string/);
});

test('gets, sets, and deletes node-head attributes', () => {
  const withNodeAttribute = [
    'aeon:mode = "strict"',
    '<panel@{id:string="hero"}:node>',
  ].join('\n');

  const read = getAeonEditNodeAttribute(withNodeAttribute, '$.panel', 'id');
  assert.equal((read.value as { readonly value?: { readonly value?: string } }).value?.value, 'hero');

  const set = setAeonEditNodeAttribute(withNodeAttribute, '$.panel', 'id', '"main"');
  assert.match(set.output?.text ?? '', /id:string="main"/);

  const deleted = deleteAeonEditNodeAttribute(withNodeAttribute, '$.panel', 'id');
  assert.equal(deleted.changed, true);
  assert.doesNotMatch(deleted.output?.text ?? '', /id:string/);
});

test('gets, sets, and deletes nested node-head attribute annotations', () => {
  const withNodeAnnotation = [
    'aeon:mode = "strict"',
    '<panel@{id@{source:string="seed"}:string="hero"}:node>',
  ].join('\n');

  const read = getAeonEditNodeAttributeAnnotation(withNodeAnnotation, '$.panel', 'id', 'source');
  assert.equal((read.value as { readonly value?: { readonly value?: string } }).value?.value, 'seed');

  const set = setAeonEditNodeAttributeAnnotation(withNodeAnnotation, '$.panel', 'id', 'source', '"ui"');
  assert.match(set.output?.text ?? '', /source:string="ui"/);

  const deleted = deleteAeonEditNodeAttributeAnnotation(withNodeAnnotation, '$.panel', 'id', 'source');
  assert.equal(deleted.changed, true);
  assert.doesNotMatch(deleted.output?.text ?? '', /source:string/);
});

test('sets an indexed occurrence from an intrinsic node snippet', () => {
  const result = setAeonEditValue('aeon:mode="strict"\n<panel(<br>)>', '$.panel[0]', '<row("text")>');
  assert.match(result.output?.text ?? '', /<panel\(<row\("text"\)>\)>/);
});

test('a plan for replacing a whole intrinsic node passes its own preflight', () => {
  const source = 'aeon:mode="strict"\n<panel("before")>';
  const result = planAeonEditSet(source, '$.panel', '<panel("after")>');
  assert.equal(result.ok, true);
  const {operations} = result.value as { operations: readonly AeonEditBatchOperation[] };
  assert.equal(preflightAeonEditBatch(source, operations).ok, true);
  assert.equal(applyAeonEditBatch(source, operations).ok, true);
});

test('whole-node edit plans include intrinsic content and metadata in their expectation', () => {
  const source = 'aeon:mode="strict"\n<panel\\PANEL\\@{id:string="old"}:node({<br:node>},(1,2))>';
  const result = planAeonEditSet(source, '$.panel', '<panel("after")>');
  const { operations } = result.value as { operations: readonly AeonEditBatchOperation[] };
  assert.equal(preflightAeonEditBatch(source, operations).ok, true);
  assert.equal(applyAeonEditBatch(source, operations).ok, true);
  for (const staleSource of [source.replace('"old"', '"new"'), source.replace('PANEL', 'NEW')]) {
    const stale = applyAeonEditBatch(staleSource, operations);
    assert.equal(stale.ok, false);
    assert.equal(stale.preflight?.diagnostics[0]?.code, 'EXPECTATION_MISMATCH');
  }
});

test('whole-node guards preserve attribute reference paths from the edited document', () => {
  for (const ref of ['~', '~>']) {
    const source = `aeon:mode="strict"\nfirst:string="one"\nsecond:string="two"\n<panel@{owner@{target:string=${ref}first}:string="nested"}>`;
    const result = planAeonEditSet(source, '$.panel', '<panel("after")>');
    const { operations } = result.value as { operations: readonly AeonEditBatchOperation[] };
    assert.equal(applyAeonEditBatch(source, operations).ok, true);
    const operation = operations[0]!;
    assert.ok('expect' in operation && operation.expect);
    const wrongType = { ...operation, expect: operation.expect.replace('target:string', 'target:number') };
    assert.equal(preflightAeonEditBatch(source, [wrongType]).diagnostics[0]?.code, 'EXPECTATION_MISMATCH');
    const stale = applyAeonEditBatch(source.replace(`${ref}first`, `${ref}second`), operations);
    assert.equal(stale.ok, false);
    assert.equal(stale.preflight?.diagnostics[0]?.code, 'EXPECTATION_MISMATCH');
  }
});

test('nested node guards preserve references when their tags match external keys', () => {
  for (const ref of ['~', '~>']) {
    const source = `aeon:mode="strict"\noutside:string="value"\nother:string="value"\nbox:object={<outside@{ref:string=${ref}outside}:node>}`;
    const result = planAeonEditSet(source, '$.box.outside', '<outside("after")>');
    const { operations } = result.value as { operations: readonly AeonEditBatchOperation[] };
    assert.equal(applyAeonEditBatch(source, operations).ok, true);
    assert.equal(preflightAeonEditBatch(source.replace(`${ref}outside`, `${ref}other`), operations).diagnostics[0]?.code,
      'EXPECTATION_MISMATCH');
  }
});

test('node guards compare references inside compound attribute values', () => {
  for (const metadata of [
    'details:object={target:string=~>outside}',
    'details:list=[~>outside]',
    '<details(<inner@{target:string=~>outside}>)>',
  ]) {
    const source = `aeon:mode="strict"\noutside:string="value"\nother:string="value"\n<panel@{${metadata}}>`;
    const result = planAeonEditSet(source, '$.panel', '<panel("after")>');
    const { operations } = result.value as { operations: readonly AeonEditBatchOperation[] };
    assert.equal(applyAeonEditBatch(source, operations).ok, true);
    assert.equal(preflightAeonEditBatch(source.replace('~>outside', '~>other'), operations).diagnostics[0]?.code,
      'EXPECTATION_MISMATCH');
  }
});

test('value guards enforce strict datatype assertions before edits', () => {
  const source = 'aeon:mode="strict"\nbox:object={label:string="before"}\n<panel("before")>';
  assert.throws(() => applyAeonEditBatch(source, [
    { command: 'set', path: '$.box', expect: '{label:number="before"}', value: '{label:string="after"}' },
  ]), /DATATYPE_LITERAL_MISMATCH/);
  assert.throws(() => applyAeonEditBatch(source, [
    { command: 'set', path: '$.panel', expect: '<panel(:number="before")>', value: '<panel("after")>' },
  ]), /DATATYPE_LITERAL_MISMATCH/);
});

test('prose edits replay normalized value and attribute guards and export Telex 2', () => {
  const input = ':mode=|strict|\nbody@{note:prose=>`  Hi`}:prose=>`  Old`';
  const value = planAeonEditSet(input, '$.body', '>` New`').value as AeonEditBatchPlan;
  const attr = planAeonEditAttributeSet(input, '$.body', 'note', '>` Changed`').value as AeonEditBatchPlan;
  const edits = [...value.operations, ...attr.operations];
  assert.equal(applyAeonEditBatch(input.replace('Old', 'Other'), edits).ok, false);
  const result = applyAeonEditBatch(input, edits);
  assert.equal(result.ok, true);
  const text = result.output!.text!;
  assert.match(text, /note:prose=>`Changed`/);
  const updated = setAeonEditValue(text, '$.body', '>` Again`').output!.text!;
  const events = exportAeonEditAes(updated).output!.events as readonly { key: string; value: { type: string; value: string } }[];
  const body = events.find(event => event.key === 'body')!;
  assert.equal(body.value.type, 'ProseLiteral');
  assert.equal(body.value.value, 'Again');
  const telex = exportAeonEditTelex(updated, true).output!.text!;
  assert.match(telex, /^telex.aes=2\n/);
  assert.match(telex, /kind=ProseLiteral\n(?:datatype=prose\n)?value=Again/);
  assert.match(exportAeonEditTelex(source).output!.text!, /^telex.aes=1\n/);
});

test('prose node guards ignore relocated datatype spans but still check content', () => {
  const input = ':mode=|strict|\nprior:string="X"\n<panel@{note:prose=>` Hi`}>';
  const plan = planAeonEditSet(input, '$.panel', '<panel("after")>').value as AeonEditBatchPlan;
  assert.equal(applyAeonEditBatch(input, plan.operations).ok, true);
  assert.equal(applyAeonEditBatch(input.replace('Hi', 'Other'), plan.operations).ok, false);
});

test('revised node guards compare referenced prose attributes in document scope', () => {
  const input = ':mode=|strict|\nfirst:prose=>` One`\nother:prose=>` Two`\n<panel@{owner:prose=~first}>';
  const plan = planAeonEditSet(input, '$.panel', '<panel("after")>').value as AeonEditBatchPlan;
  assert.equal(applyAeonEditBatch(input, plan.operations).ok, true);
  assert.equal(applyAeonEditBatch(input.replace('~first', '~other'), plan.operations).ok, false);
});
