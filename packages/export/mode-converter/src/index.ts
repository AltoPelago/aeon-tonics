import { createHeaderRootPath, extendPath, formatPath, isHeaderPath, resolveEventSubpath, type AssignmentEvent, type AttributeEntry } from '../../../../../aeon/implementations/typescript/packages/aes/dist/index.js';
import { formatReferenceTargetPath } from '../../../../../aeon/implementations/typescript/packages/aes/dist/reference-target.js';
import { compile } from '../../../../../aeon/implementations/typescript/packages/core/dist/index.js';
import {
  formatClarifierValue,
  type Attribute,
  type AttributeValue,
  type Binding,
  type NodeLiteral,
  type ObjectNode,
  type ReferencePathSegment,
  type TypeAnnotation,
  type Value,
} from '../../../../../aeon/implementations/typescript/packages/parser/dist/index.js';
import { minimize } from '../../minizer/dist/index.js';
import { topLevelHeaderField } from '../../minizer/dist/header-events.js';

export type AeonModeConversionTarget = 'strict' | 'transport' | 'custom';

export interface ConvertAeonModeOptions {
  readonly target: AeonModeConversionTarget;
  readonly trailingNewline?: boolean;
  readonly preserveDatatypes?: readonly string[];
}

export interface ConvertAeonModeResult {
  readonly text: string;
}

const DEFAULT_PRESERVED_DATATYPES = new Set(['embed', 'inline', 'envelope']);
const FIXED_RADIX_DATATYPES = new Set(['radix2', 'radix6', 'radix8', 'radix12']);
const RESERVED_V1_DATATYPES = new Set([
  'n', 'number', 'int', 'int8', 'int16', 'int32', 'int64',
  'uint', 'uint8', 'uint16', 'uint32', 'uint64',
  'float', 'float32', 'float64',
  'string', 'trimtick', 'prose', 'boolean', 'bool', 'toggle', 'infinity', 'nan',
  'hex', 'date', 'time', 'datetime', 'wtc',
  'encoding', 'base64', 'embed', 'inline',
  'radix', 'radix2', 'radix6', 'radix8', 'radix12',
  'sep', 'symbol', 'set',
  'tuple', 'list', 'object', 'obj', 'envelope', 'o', 'node', 'null',
]);

interface InferenceContext {
  readonly pathToEvent: ReadonlyMap<string, AssignmentEvent>;
}

export function convertAeonMode(source: string, options: ConvertAeonModeOptions): ConvertAeonModeResult {
  const compiled = compile(source, {
    datatypePolicy: 'allow_custom',
    maxAttributeDepth: 8,
    maxGenericDepth: 8,
    maxSeparatorDepth: 8,
  });
  if (compiled.errors.length > 0) {
    const first = compiled.errors[0]!;
    throw new Error(first.message);
  }

  const preserve = new Set([
    ...DEFAULT_PRESERVED_DATATYPES,
    ...(options.preserveDatatypes ?? []),
  ].map((datatype) => datatype.toLowerCase()));
  if (options.target === 'strict') {
    assertNoCustomDatatypes(compiled.events);
  }
  const converted = convertEvents(compiled.events, options.target, preserve);
  return minimize(converted, options.trailingNewline === undefined ? {} : { trailingNewline: options.trailingNewline });
}

function convertEvents(
  events: readonly AssignmentEvent[],
  target: AeonModeConversionTarget,
  preserve: ReadonlySet<string>,
): readonly AssignmentEvent[] {
  const inference = createInferenceContext(events);
  const mode = events.find((event) => topLevelHeaderField(event) === 'mode');
  const modeHeader = createModeHeaderEvent(target, mode, events[0]);
  const converted = events.map((event) => {
    if (event === mode) return modeHeader;
    if (isHeaderPath(event.path)) return event;
    return convertEvent(event, target, preserve, inference);
  });
  return mode ? converted : [modeHeader, ...converted];
}

function convertEvent(
  event: AssignmentEvent,
  target: AeonModeConversionTarget,
  preserve: ReadonlySet<string>,
  inference: InferenceContext,
): AssignmentEvent {
  const { datatype: _datatype, annotations: _annotations, ...base } = event;
  const value = convertValue(event.value, target, preserve, false, inference);
  if (value.type === 'NodeLiteral') return { ...base, value };
  const datatype = convertDatatype(event.datatype, value, target, preserve, inference);
  return {
    ...base,
    value,
    ...(datatype === undefined ? {} : { datatype }),
    ...(event.annotations ? { annotations: convertAnnotationMap(event.annotations, target, preserve, inference) } : {}),
  };
}

function convertValue(
  value: Value,
  target: AeonModeConversionTarget,
  preserve: ReadonlySet<string>,
  anonymous: boolean,
  inference: InferenceContext,
): Value {
  switch (value.type) {
    case 'TypedValue': {
      const datatype = formatDatatype(value.datatype);
      const convertedInner = convertValue(value.value, target, preserve, false, inference);
      const attributes = convertAttributes(value.attributes, target, preserve, inference);
      if (target === 'transport' && !shouldPreserveDatatype(datatype, preserve)) {
        if (attributes.length === 0 && !value.structuralId) {
          return convertedInner;
        }
        return { ...value, datatype: null, attributes, value: convertedInner };
      }
      const nextDatatype = target !== 'transport'
        ? value.datatype ?? createTypeAnnotation(inferDatatype(convertedInner, inference), value)
        : value.datatype;
      return { ...value, datatype: nextDatatype, attributes, value: convertedInner };
    }
    case 'ObjectNode':
      return convertObjectNode(value, target, preserve, inference);
    case 'ListNode':
      return {
        ...value,
        elements: value.elements.map((element) => convertElementValue(element, target, preserve, inference)),
      };
    case 'TupleLiteral':
      return {
        ...value,
        elements: value.elements.map((element) => convertElementValue(element, target, preserve, inference)),
      };
    case 'NodeLiteral':
      return convertNodeLiteral(value, target, preserve, inference);
    case 'CloneReference':
    case 'PointerReference':
    case 'StringLiteral':
    case 'SymbolicLiteral':
    case 'NumberLiteral':
    case 'InfinityLiteral':
    case 'NaNLiteral':
    case 'NullLiteral':
    case 'BooleanLiteral':
    case 'ToggleLiteral':
    case 'HexLiteral':
    case 'RadixLiteral':
    case 'EncodingLiteral':
    case 'SeparatorLiteral':
    case 'SansaAddressLiteral':
    case 'DateLiteral':
    case 'DateTimeLiteral':
    case 'TimeLiteral':
      return target !== 'transport' && anonymous
        ? createTypedValue(inferDatatype(value, inference), value)
        : value;
    default: {
      const unsupported: { readonly type: 'ProseLiteral' } = value;
      throw new TypeError(unsupported.type + ' is unsupported by the historical mode-converter');
    }
  }
}

function convertElementValue(
  value: Value,
  target: AeonModeConversionTarget,
  preserve: ReadonlySet<string>,
  inference: InferenceContext,
): Value {
  const converted = convertValue(value, target, preserve, true, inference);
  return target !== 'transport' && converted.type !== 'TypedValue' && converted.type !== 'NodeLiteral'
    ? createTypedValue(inferDatatype(converted, inference), converted)
    : converted;
}

function convertObjectNode(
  value: ObjectNode,
  target: AeonModeConversionTarget,
  preserve: ReadonlySet<string>,
  inference: InferenceContext,
): ObjectNode {
  return {
    ...value,
    bindings: value.bindings.map((binding) => convertBinding(binding, target, preserve, inference)),
  };
}

function convertNodeLiteral(
  value: NodeLiteral,
  target: AeonModeConversionTarget,
  preserve: ReadonlySet<string>,
  inference: InferenceContext,
): NodeLiteral {
  const currentDatatype = formatDatatype(value.datatype);
  const datatype = target !== 'transport'
    ? value.datatype ?? createTypeAnnotation('node', value)
    : shouldPreserveDatatype(currentDatatype, preserve) ? value.datatype : null;
  return {
    ...value,
    datatype,
    attributes: convertAttributes(value.attributes, target, preserve, inference),
    children: value.children.map((child) => convertElementValue(child, target, preserve, inference)),
  };
}

function convertBinding(
  binding: Binding,
  target: AeonModeConversionTarget,
  preserve: ReadonlySet<string>,
  inference: InferenceContext,
): Binding {
  const convertedValue = convertValue(binding.value, target, preserve, false, inference);
  if (convertedValue.type === 'NodeLiteral') return { ...binding, value: convertedValue };
  const currentDatatype = formatDatatype(binding.datatype);
  const nextDatatype = convertTypeAnnotation(binding.datatype, convertedValue, target, preserve, inference);
  return {
    ...binding,
    value: convertedValue,
    attributes: convertAttributes(binding.attributes, target, preserve, inference),
    datatype: target === 'transport' && !shouldPreserveDatatype(currentDatatype, preserve)
      ? null
      : nextDatatype,
  };
}

function convertAttributes(
  attributes: readonly Attribute[],
  target: AeonModeConversionTarget,
  preserve: ReadonlySet<string>,
  inference: InferenceContext,
): readonly Attribute[] {
  return attributes.map((attribute) => ({
    ...attribute,
    entries: new Map([...attribute.entries.entries()].map(([key, entry]) => [
      key,
      convertAttributeValue(entry, target, preserve, inference),
    ])),
  }));
}

function convertAttributeValue(
  entry: AttributeValue,
  target: AeonModeConversionTarget,
  preserve: ReadonlySet<string>,
  inference: InferenceContext,
): AttributeValue {
  const value = convertValue(entry.value, target, preserve, false, inference);
  if (value.type === 'NodeLiteral') return { ...entry, value };
  const datatype = convertTypeAnnotation(entry.datatype, value, target, preserve, inference);
  return {
    ...entry,
    value,
    attributes: convertAttributes(entry.attributes, target, preserve, inference),
    datatype,
  };
}

function convertAnnotationMap(
  annotations: ReadonlyMap<string, AttributeEntry>,
  target: AeonModeConversionTarget,
  preserve: ReadonlySet<string>,
  inference: InferenceContext,
): ReadonlyMap<string, AttributeEntry> {
  return new Map([...annotations.entries()].map(([key, entry]) => {
    const value = convertValue(entry.value, target, preserve, false, inference);
    if (value.type === 'NodeLiteral') return [key, { value }];
    const datatype = convertDatatype(entry.datatype, value, target, preserve, inference);
    const next: AttributeEntry = {
      ...(entry.structuralId !== undefined ? { structuralId: entry.structuralId } : {}),
      value,
      ...(datatype === undefined ? {} : { datatype }),
      ...(entry.annotations ? { annotations: convertAnnotationMap(entry.annotations, target, preserve, inference) } : {}),
    };
    return [key, next];
  }));
}

function convertTypeAnnotation(
  datatype: TypeAnnotation | null,
  value: Value,
  target: AeonModeConversionTarget,
  preserve: ReadonlySet<string>,
  inference: InferenceContext,
): TypeAnnotation | null {
  const current = formatDatatype(datatype);
  if (target === 'transport') {
    return shouldPreserveDatatype(current, preserve) ? datatype : null;
  }
  return datatype ?? createTypeAnnotation(inferDatatype(value, inference), value);
}

function convertDatatype(
  datatype: string | undefined,
  value: Value,
  target: AeonModeConversionTarget,
  preserve: ReadonlySet<string>,
  inference: InferenceContext,
): string | undefined {
  if (target === 'transport') {
    return shouldPreserveDatatype(datatype, preserve) ? datatype : undefined;
  }
  return datatype ?? inferDatatype(value, inference);
}

function inferDatatype(value: Value, inference?: InferenceContext, seenReferences: readonly string[] = []): string {
  switch (value.type) {
    case 'TypedValue':
      return value.datatype ? formatDatatype(value.datatype) : inferDatatype(value.value, inference, seenReferences);
    case 'StringLiteral':
      return value.trimticks ? 'trimtick' : 'string';
    case 'SymbolicLiteral':
      return 'symbol';
    case 'NumberLiteral':
      return 'number';
    case 'InfinityLiteral':
      return 'infinity';
    case 'NaNLiteral':
      return 'nan';
    case 'NullLiteral':
      return 'null';
    case 'BooleanLiteral':
      return 'boolean';
    case 'ToggleLiteral':
      return 'toggle';
    case 'HexLiteral':
      return 'hex';
    case 'RadixLiteral':
      return 'radix';
    case 'EncodingLiteral':
      return 'encoding';
    case 'SeparatorLiteral':
    case 'SansaAddressLiteral':
      return 'sep';
    case 'DateLiteral':
      return 'date';
    case 'DateTimeLiteral':
      return value.raw.includes('&') ? 'wtc' : 'datetime';
    case 'TimeLiteral':
      return 'time';
    case 'ObjectNode':
      return 'object';
    case 'ListNode':
      return 'list';
    case 'TupleLiteral':
      return 'tuple';
    case 'NodeLiteral':
      return 'node';
    case 'CloneReference':
    case 'PointerReference':
      return inferReferenceDatatype(value.path, inference, seenReferences) ?? 'ref';
    default: {
      const unsupported: { readonly type: 'ProseLiteral' } = value;
      throw new TypeError(unsupported.type + ' is unsupported by the historical mode-converter');
    }
  }
}

function inferReferenceDatatype(
  path: readonly ReferencePathSegment[],
  inference: InferenceContext | undefined,
  seenReferences: readonly string[],
): string | null {
  if (!inference) {
    return null;
  }

  const referencePath = formatReferenceTargetPath(path);
  if (seenReferences.includes(referencePath)) {
    return null;
  }

  const target = resolveReferenceValue(path, inference);
  return target ? inferDatatype(target, inference, [...seenReferences, referencePath]) : null;
}

function resolveReferenceValue(
  path: readonly ReferencePathSegment[],
  inference: InferenceContext,
): Value | null {
  for (let split = path.length; split >= 1; split--) {
    const prefix = path.slice(0, split);
    if (prefix.some(isReferenceAttrSegment)) {
      continue;
    }

    const event = inference.pathToEvent.get(formatReferenceTargetPath(prefix));
    if (!event) {
      continue;
    }

    return resolveEventSubpath(event, path.slice(split));
  }

  return null;
}

function isReferenceAttrSegment(
  segment: ReferencePathSegment,
): segment is Extract<ReferencePathSegment, { readonly type: 'attr' }> {
  return typeof segment === 'object' && segment !== null && segment.type === 'attr';
}

function createInferenceContext(events: readonly AssignmentEvent[]): InferenceContext {
  return {
    pathToEvent: new Map(events.map((event) => [formatPath(event.path), event])),
  };
}

function assertNoCustomDatatypes(events: readonly AssignmentEvent[]): void {
  for (const event of events) {
    if (isHeaderPath(event.path)) continue;
    assertStringDatatypeIsReserved(event.datatype);
    assertValueHasNoCustomDatatypes(event.value);
    assertAnnotationMapHasNoCustomDatatypes(event.annotations);
  }
}

function assertValueHasNoCustomDatatypes(value: Value): void {
  switch (value.type) {
    case 'TypedValue':
      assertTypeAnnotationIsReserved(value.datatype);
      assertAttributesHaveNoCustomDatatypes(value.attributes);
      assertValueHasNoCustomDatatypes(value.value);
      return;
    case 'ObjectNode':
      assertAttributesHaveNoCustomDatatypes(value.attributes);
      for (const binding of value.bindings) {
        assertTypeAnnotationIsReserved(binding.datatype);
        assertAttributesHaveNoCustomDatatypes(binding.attributes);
        assertValueHasNoCustomDatatypes(binding.value);
      }
      return;
    case 'ListNode':
    case 'TupleLiteral':
      assertAttributesHaveNoCustomDatatypes(value.attributes);
      for (const element of value.elements) {
        assertValueHasNoCustomDatatypes(element);
      }
      return;
    case 'NodeLiteral':
      assertTypeAnnotationIsReserved(value.datatype);
      assertAttributesHaveNoCustomDatatypes(value.attributes);
      for (const child of value.children) {
        assertValueHasNoCustomDatatypes(child);
      }
      return;
    case 'CloneReference':
    case 'PointerReference':
    case 'StringLiteral':
    case 'SymbolicLiteral':
    case 'NumberLiteral':
    case 'InfinityLiteral':
    case 'NaNLiteral':
    case 'NullLiteral':
    case 'BooleanLiteral':
    case 'ToggleLiteral':
    case 'HexLiteral':
    case 'RadixLiteral':
    case 'EncodingLiteral':
    case 'SeparatorLiteral':
    case 'DateLiteral':
    case 'DateTimeLiteral':
    case 'TimeLiteral':
    case 'SansaAddressLiteral':
      return;
    default: {
      const unsupported: { readonly type: 'ProseLiteral' } = value;
      throw new TypeError(unsupported.type + ' is unsupported by the historical mode-converter');
    }
  }
}

function assertAttributesHaveNoCustomDatatypes(attributes: readonly Attribute[]): void {
  for (const attribute of attributes) {
    for (const entry of attribute.entries.values()) {
      assertTypeAnnotationIsReserved(entry.datatype);
      assertAttributesHaveNoCustomDatatypes(entry.attributes);
      assertValueHasNoCustomDatatypes(entry.value);
    }
  }
}

function assertAnnotationMapHasNoCustomDatatypes(annotations: ReadonlyMap<string, AttributeEntry> | undefined): void {
  if (!annotations) {
    return;
  }

  for (const entry of annotations.values()) {
    assertStringDatatypeIsReserved(entry.datatype);
    assertValueHasNoCustomDatatypes(entry.value);
    assertAnnotationMapHasNoCustomDatatypes(entry.annotations);
  }
}

function assertTypeAnnotationIsReserved(datatype: TypeAnnotation | null): void {
  if (datatype) {
    assertStringDatatypeIsReserved(formatDatatype(datatype));
  }
}

function assertStringDatatypeIsReserved(datatype: string | undefined): void {
  if (datatype && isCustomDatatype(datatype)) {
    throw new Error(`Cannot convert custom datatype to strict mode: ${datatype}`);
  }
}

function shouldPreserveDatatype(datatype: string | undefined, preserve: ReadonlySet<string>): boolean {
  if (!datatype) {
    return false;
  }

  const base = datatypeBase(datatype).toLowerCase();
  return preserve.has(base) || FIXED_RADIX_DATATYPES.has(base) || hasDatatypeShape(datatype) || isCustomDatatype(datatype);
}

function datatypeBase(datatype: string): string {
  const generic = datatype.indexOf('<');
  const bracket = datatype.indexOf('[');
  const end = [generic, bracket]
    .filter((index) => index >= 0)
    .reduce((left, right) => Math.min(left, right), datatype.length);
  return datatype.slice(0, end);
}

function hasDatatypeShape(datatype: string): boolean {
  return datatype.includes('<') || datatype.includes('[');
}

function isCustomDatatype(datatype: string): boolean {
  const bracketless = datatype.replace(/\[[^\]]*\]/g, '');
  const names = bracketless.match(/[A-Za-z_][A-Za-z0-9_.:-]*/g) ?? [];
  return names.some((name) => !RESERVED_V1_DATATYPES.has(name.toLowerCase()));
}

function formatDatatype(datatype: TypeAnnotation | null): string {
  if (!datatype) {
    return '';
  }
  const generics = datatype.genericArgs.length > 0 ? `<${datatype.genericArgs.join(', ')}>` : '';
  const clarifiers = datatype.clarifiers.length > 0
    ? `[${datatype.clarifiers.map(formatClarifierValue).join(', ')}]`
    : '';
  return `${datatype.name}${generics}${clarifiers}`;
}

function createTypeAnnotation(name: string, owner: { readonly span: TypeAnnotation['span'] }): TypeAnnotation {
  return {
    type: 'TypeAnnotation',
    name,
    genericArgs: [],
    clarifiers: [],
    span: owner.span,
  };
}

function createTypedValue(datatype: string, value: Value): Value {
  return {
    type: 'TypedValue',
    structuralId: null,
    datatype: createTypeAnnotation(datatype, value),
    attributes: [],
    value,
    span: value.span,
  };
}

function createModeHeaderEvent(
  target: AeonModeConversionTarget,
  mode: AssignmentEvent | undefined,
  firstEvent: AssignmentEvent | undefined,
): AssignmentEvent {
  const span = mode?.span ?? firstEvent?.span ?? {
    start: { line: 1, column: 1, offset: 0 },
    end: { line: 1, column: 1, offset: 0 },
  };
  return {
    ...mode,
    path: extendPath(createHeaderRootPath(), 'mode'),
    key: 'mode',
    sourcePlane: 'header',
    span,
    value: {
      type: 'StringLiteral',
      value: target,
      raw: target,
      delimiter: '"',
      span,
    },
  };
}
