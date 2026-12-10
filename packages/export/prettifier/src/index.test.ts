import test from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../../../../../aeon/implementations/typescript/packages/core/dist/index.js';
import { formatPath, projectPortableEvents } from '../../../../../aeon/implementations/typescript/packages/aes/dist/index.js';
import { prettify, prettifyAeon } from './index.js';

test('prettify deduplicates detached attributes with equivalent number values', () => {
  const [binding] = compile('<n@{amount:number=1_000}>').events;
  const [projection] = compile('<n@{amount:number=1000}>').events;
  assert.ok(binding && projection?.annotations);
  const replay = compile(prettify([{...binding, annotations: projection.annotations}]).text);
  assert.deepEqual(replay.errors, []);
  assert.deepEqual(projectPortableEvents(replay.events), projectPortableEvents([binding]));
});

test('prettify renders native binding attributes on the intrinsic node', () => {
  const [event] = compile('<section@{own="own"}>').events;
  const [label] = compile('label="label"').events;
  assert.ok(event && label);
  const annotations = new Map(event.annotations);
  annotations.set('label', {value: label.value});
  const output = prettify([{...event, annotations}]).text;
  const replay = compile(output);
  assert.deepEqual(replay.errors, []);
  assert.deepEqual([...replay.events[0]!.annotations!.keys()], ['label', 'own']);

  annotations.set('own', {value: label.value});
  assert.throws(() => prettify([{...event, annotations}]), /Conflicting attribute "own"/);
});

test('prettify rejects a native node whose named key differs from its tag', () => {
  const [event] = compile('<section>').events;
  assert.ok(event);
  const mismatched = {
    ...event,
    path: { segments: [{type: 'root'}, {type: 'member', key: 'view'}] } as const,
  };
  assert.throws(() => prettify([mismatched]), /Node tag "section" must match its key "view"/);
});

test("prettify keeps a node child's trimtick kind and payload", () => {
  const source = 'aeon:mode="strict"\n<tag(:trimtick=>`\n    a\\`b\n  c\\\\d\n `)>';
  const before = compile(source);
  assert.deepEqual(before.errors, []);
  const after = compile(prettifyAeon(source).text);
  assert.deepEqual(after.errors, []);
  assert.deepEqual(projectPortableEvents(after.events), projectPortableEvents(before.events));
});

test('prettify preserves symbolic spelling, identities and reference targets through nested formatting', () => {
  const source = String.raw`stage\STATE\@{kind:symbol=|metadata|}:symbol=|ready\|now|
items=[|one|,{value\VALUE\=|two|}]
copy=~stage
pointer=~>items[1].value`;
  const before = compile(source);
  assert.deepEqual(before.errors, []);
  const result = prettifyAeon(source);
  const after = compile(result.text);
  assert.deepEqual(after.errors, []);
  assert.match(result.text, /\|ready\\\|now\|/);
  const observed = (events: typeof before.events) => projectPortableEvents(events)
    .map(({path, kind, identity, datatype, value}) => ({path, kind, identity, datatype, value}));
  assert.deepEqual(observed(after.events), observed(before.events));
  assert.equal(prettifyAeon(result.text).text, result.text);
});

test('prettify keeps quoted body reference targets distinct from same-named header fields', () => {
  const source = 'aeon:header={x:object={leaf=1}}\n"aeon:x"={leaf=2}\ncopy=~["aeon:x"].leaf\npointer=~>["aeon:x"].leaf';
  const before = compile(source);
  assert.deepEqual(before.errors, []);
  const result = prettifyAeon(source);
  assert.match(result.text, /^"aeon:x" = \{$/m);
  const after = compile(result.text);
  assert.deepEqual(after.errors, []);
  assert.equal(after.events.find((event) => event.key === 'copy')?.value.type, 'CloneReference');
  assert.equal(after.events.find((event) => event.key === 'pointer')?.value.type, 'PointerReference');
  assert.deepEqual(projectPortableEvents(after.events), projectPortableEvents(before.events));
  for (const sigil of ['~', '~>']) {
    const missingBodyDescendant = `aeon:header={x={leaf=1}}\n"aeon:x"={}\nref=${sigil}["aeon:x"].leaf`;
    assert.deepEqual(compile(missingBodyDescendant).errors.map(({ code }) => code), ['MISSING_REFERENCE_TARGET']);
  }
});

test('prettify preserves intrinsic nodes, child order and identities', () => {
  const source = String.raw`<tag\ROOT\@{source\META\:string="user",<badge\BADGE\>}(\CHILD\:string="text",<part>,<part>)>
object={<section>}
attached@{<mark>}=true
copy=~tag[0]`;
  const result = prettifyAeon(source);
  assert.equal(result.text, String.raw`<tag\ROOT\@{source\META\:string = "user", <badge\BADGE\>}(
  \CHILD\:string = "text",
  <part>,
  <part>
)>
object = {
  <section>
}
attached@{<mark>} = true
copy = ~tag[0]`);
  const before = compile(source);
  const after = compile(result.text);
  assert.deepEqual(before.errors, []);
  assert.deepEqual(after.errors, []);
  assert.deepEqual(projectPortableEvents(after.events), projectPortableEvents(before.events));
  assert.equal(prettifyAeon(result.text).text, result.text);
});

test('prettify expands minimized aeon without reordering top-level bindings', () => {
  const source = 'z:number=1\naeon:mode="strict"\napp:object={name:string="AEON",config:object={debug:boolean=true},items:list=[1,{done:boolean=true}]}\ncopy=~app.name';
  const result = prettifyAeon(source);

  assert.equal(
    result.text,
    [
      'z:number = 1',
      '"aeon":mode = "strict"',
      'app:object = {',
      '  name:string = "AEON"',
      '  config:object = {',
      '    debug:boolean = true',
      '  }',
      '  items:list = [',
      '    1,',
      '    {',
      '      done:boolean = true',
      '    }',
      '  ]',
      '}',
      'copy = ~app.name',
    ].join('\n'),
  );

  const roundTrip = compile(result.text);
  assert.equal(roundTrip.errors.length, 0);
  const bindings = (events: typeof roundTrip.events) => events.map((event) =>
    [formatPath(event.path), event.sourcePlane, event.datatype]);
  assert.deepEqual(bindings(roundTrip.events), bindings(compile(source).events));
});

test('prettify renders typed header fields within the structured preamble', () => {
  const compiled = compile([
    'aeon:header = {',
    '  mode:string = "strict"',
    '  encoding:string = "utf-8"',
    '}',
  ].join('\n'));
  assert.equal(compiled.errors.length, 0);

  const result = prettify(compiled.events, { trailingNewline: true });

  assert.equal(result.text, 'aeon:header = {\n  mode:string = "strict"\n  encoding:string = "utf-8"\n}\n');
  assert.equal(compile(result.text).errors.length, 0);
});

test('prettify renders reference attribute paths with explicit attribute-space segments', () => {
  const source = 'value@{meta:string="ok","x.y":string="dot"}=1\ncopy=~value.@.meta\nquoted=~value.@.["x.y"]';
  const result = prettifyAeon(source);

  assert.equal(
    result.text,
    [
      'value@{meta:string = "ok", "x.y":string = "dot"} = 1',
      'copy = ~value.@.meta',
      'quoted = ~value.@.["x.y"]',
    ].join('\n'),
  );
  assert.doesNotMatch(result.text, /~value@/);
  assert.equal(compile(result.text, { maxAttributeDepth: 2 }).errors.length, 0);
});
