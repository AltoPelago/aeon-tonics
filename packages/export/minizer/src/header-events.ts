import { isHeaderPath, type AssignmentEvent, type AttributeEntry } from '../../../../../aeon/implementations/typescript/packages/aes/dist/index.js';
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
export function hasRevisedEvents(events: readonly AssignmentEvent[], target?: 'header-prose' | 'legacy'): boolean {
  let revised = target === 'header-prose';
  let trimticks = false;
  // Native callers may share subtrees, annotation maps and metadata. Scan
  // each identity once, without expanding the graph into occurrences.
  const seen = new Set<object>();
  const pending: Value[] = [];
  const annotations: ReadonlyMap<string, AttributeEntry>[] = [];
  const attributes: Attribute[] = [];
  function enqueue<T extends object>(work: T[], item: T): void {
    if (seen.has(item)) return;
    seen.add(item);
    work.push(item);
  }

  for (const event of events) {
    if (event.intrinsicDatatype) revised = true;
    enqueue(pending, event.value);
    if (event.annotations) enqueue(annotations, event.annotations);
  }
  while (annotations.length) {
    for (const entry of annotations.pop()!.values()) {
      enqueue(pending, entry.value);
      if (entry.annotations) enqueue(annotations, entry.annotations);
    }
  }
  while (pending.length || attributes.length) {
    if (attributes.length) {
      for (const entry of attributes.pop()!.entries.values()) {
        enqueue(pending, entry.value);
        for (const attribute of entry.attributes) enqueue(attributes, attribute);
      }
      continue;
    }
    const value = pending.pop()!;
    if ('attributes' in value) {
      for (const attribute of value.attributes) enqueue(attributes, attribute);
    }
    switch (value.type) {
      case 'ProseLiteral': revised = true; break;
      case 'StringLiteral': if (value.trimticks) trimticks = true; break;
      case 'TypedValue': enqueue(pending, value.value); break;
      case 'ObjectNode':
        for (const binding of value.bindings) {
          enqueue(pending, binding.value);
          for (const attribute of binding.attributes) enqueue(attributes, attribute);
        }
        break;
      case 'ListNode':
      case 'TupleLiteral':
        for (const element of value.elements) enqueue(pending, element);
        break;
      case 'NodeLiteral':
        for (const child of value.children) enqueue(pending, child);
        break;
    }
  }
  if (revised && trimticks) throw new TypeError('Legacy trimticks and revised prose cannot share a document.');
  if (revised && target === 'legacy') throw new TypeError('Cannot render revised events in the legacy grammar.');
  return revised;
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
