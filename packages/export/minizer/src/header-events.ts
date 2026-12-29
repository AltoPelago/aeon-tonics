import { isHeaderPath, type AssignmentEvent } from '../../../../../aeon/implementations/typescript/packages/aes/dist/index.js';
import type { Attribute, Value } from '../../../../../aeon/implementations/typescript/packages/parser/dist/index.js';
import { tokenize, TokenType } from '../../../../../aeon/implementations/typescript/packages/lexer/dist/index.js';

// A leading header colon selects the revised grammar. A backtick marker
// alone is ambiguous with a legacy trimtick, so never select by body text.
export function hasRevisedHeader(source: string): boolean {
  const start = source.trimStart();
  if (!start.startsWith('/') && !start.startsWith('#!')) return start.startsWith(':');
  return tokenize(source, { target: 'header-prose' }).tokens[0]?.type === TokenType.Colon;
}

// Native events do not always carry a grammar tag. Only use evidence that
// cannot occur in a legacy document, never a field name or declared type.
export function hasRevisedEvents(events: readonly AssignmentEvent[]): boolean {
  return events.some(event => event.intrinsicDatatype || event.value.type === 'ProseLiteral' ||
    (event.annotations && hasProseAnnotations(event.annotations)) ||
    ((topLevelMemberKey(event) !== undefined || topLevelHeaderField(event) !== undefined) && containsProse(event.value)));
}

function hasProseAnnotations(entries: NonNullable<AssignmentEvent['annotations']>): boolean {
  for (const entry of entries.values()) {
    if (containsProse(entry.value) || (entry.annotations && hasProseAnnotations(entry.annotations))) return true;
  }
  return false;
}

function hasProseAttributes(attributes: readonly Attribute[]): boolean {
  for (const attribute of attributes) {
    for (const entry of attribute.entries.values()) {
      if (containsProse(entry.value) || hasProseAttributes(entry.attributes)) return true;
    }
  }
  return false;
}

// setParsed receives one tree before the compiler emits its descendant events.
function containsProse(value: Value): boolean {
  if ('attributes' in value && hasProseAttributes(value.attributes)) return true;
  switch (value.type) {
    case 'ProseLiteral': return true;
    case 'TypedValue': return containsProse(value.value);
    case 'ObjectNode': return value.bindings.some(b => containsProse(b.value) || hasProseAttributes(b.attributes));
    case 'ListNode':
    case 'TupleLiteral': return value.elements.some(containsProse);
    case 'NodeLiteral': return value.children.some(containsProse);
    default: return false;
  }
}

export interface TopLevelBinding {
  readonly event: AssignmentEvent;
  readonly key: string;
}

export function topLevelMemberKey(event: AssignmentEvent): string | undefined {
  const [root, member] = event.path.segments;
  return event.path.segments.length === 2 && root?.type === 'root' && member?.type === 'member'
    ? member.key : undefined;
}

export function topLevelHeaderField(event: AssignmentEvent, inferLegacyHeader = true): string | undefined {
  const segments = event.path.segments;
  if (isHeaderPath(event.path)) {
    const field = segments[2];
    return segments.length === 3 && field?.type === 'member' ? field.key : undefined;
  }
  const key = topLevelMemberKey(event);
  if (key === undefined || event.sourcePlane === 'body') return undefined;
  if (event.sourcePlane === 'header'
    || (inferLegacyHeader && key.startsWith('aeon:') && event.value.type !== 'NodeLiteral')) {
    return key.replace(/^aeon:/u, '');
  }
  return undefined;
}

export function documentBindings(events: readonly AssignmentEvent[]): {
  readonly header: TopLevelBinding[];
  readonly body: TopLevelBinding[];
  readonly structuredHeader: boolean;
} {
  const header: TopLevelBinding[] = [];
  const body: TopLevelBinding[] = [];
  const inferLegacyHeader = !events.some((event) => isHeaderPath(event.path));
  for (const event of events) {
    const field = topLevelHeaderField(event, inferLegacyHeader);
    if (field !== undefined) {
      header.push({ event, key: field });
    } else if (event.sourcePlane !== 'header') {
      const key = topLevelMemberKey(event);
      if (key !== undefined) body.push({ event, key });
    }
  }
  const structuredHeader = header.some((binding) => !canRenderShorthand(binding));
  return { header, body, structuredHeader };
}

function canRenderShorthand({ event, key }: TopLevelBinding): boolean {
  // Structured syntax carries metadata, intrinsic nodes and reserved field names.
  if (event.value.type === 'NodeLiteral' || event.structuralId || event.datatype || event.annotations?.size
    || key === 'header' || key === 'envelope') return false;
  const [token] = tokenize(key).tokens;
  return token?.type === TokenType.Identifier && token.value === key;
}
