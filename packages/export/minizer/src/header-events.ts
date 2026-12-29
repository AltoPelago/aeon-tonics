import { isHeaderPath, type AssignmentEvent } from '../../../../../aeon/implementations/typescript/packages/aes/dist/index.js';
import { tokenize, TokenType } from '../../../../../aeon/implementations/typescript/packages/lexer/dist/index.js';

// A leading header colon selects the revised grammar. A backtick marker
// alone is ambiguous with a legacy trimtick, so never select by body text.
export function hasRevisedHeader(source: string): boolean {
  const start = source.trimStart();
  if (!start.startsWith('/')) return start.startsWith(':');
  return tokenize(source, { target: 'header-prose' }).tokens[0]?.type === TokenType.Colon;
}

export function isRevisedMode(event: AssignmentEvent): boolean {
  return event.datatype === 'symbol' && event.value.type === 'SymbolicLiteral';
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
