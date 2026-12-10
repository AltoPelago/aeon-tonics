import { createHeaderRootPath, formatPath, type AssignmentEvent, type AttributeEntry } from '../../../../../aeon/implementations/typescript/packages/aes/dist/index.js';
import { compile, type AnnotationRecord } from '../../../../../aeon/implementations/typescript/packages/core/dist/index.js';
import { tokenize, TokenType, type Token } from '../../../../../aeon/implementations/typescript/packages/lexer/dist/index.js';
import type { Attribute, Value } from '../../../../../aeon/implementations/typescript/packages/parser/dist/index.js';
import { documentBindings, topLevelHeaderField, topLevelMemberKey } from '../../minizer/dist/header-events.js';
import { minimize, renderMinimizedBinding } from '../../minizer/dist/index.js';

export type CompactCommentMode = 'semantic' | 'all' | 'none';

export interface CompactOptions {
  readonly comments?: CompactCommentMode;
  readonly trailingNewline?: boolean;
}

export interface CompactResult {
  readonly text: string;
}

const headerRoot = formatPath(createHeaderRootPath());

interface PreservedComment {
  readonly raw: string;
  readonly offset: number;
  readonly form: 'line' | 'block';
  readonly targetPath?: string;
  readonly placement?: {
    readonly after?: CompactPlacementPart;
    readonly before?: CompactPlacementPart;
  };
}

type CompactPlacementPart = 'key' | 'attributes' | 'datatype-colon' | 'datatype' | 'equals' | 'value';

interface RenderedLandmark {
  readonly part: CompactPlacementPart;
  readonly start: number;
  readonly end: number;
}

export function compactAeon(source: string, options: CompactOptions = {}): CompactResult {
  const compiled = compile(source);
  if (compiled.errors.length > 0) {
    const first = compiled.errors[0]!;
    throw new Error(first.message);
  }
  return compactSource(compiled.events, source, compiled.events, compiled.annotations ?? [], options);
}

export function compact(
  aes: readonly AssignmentEvent[],
  source: string,
  options: CompactOptions = {},
): CompactResult {
  const compiled = options.comments === 'none' ? undefined : compile(source);
  if (!compiled || compiled.errors.length > 0) {
    return compactWithAnnotations(aes, source, [], options);
  }
  return compactSource(aes, source, compiled.events, compiled.annotations ?? [], options);
}

function compactSource(
  events: readonly AssignmentEvent[],
  source: string,
  sourceEvents: readonly AssignmentEvent[],
  annotations: readonly AnnotationRecord[],
  options: CompactOptions,
): CompactResult {
  const compacted = compactWithAnnotations(events, source, annotations, options);
  const hasHeaderAnnotations = annotations.some(({ target }) =>
    target.kind === 'path' && target.path.startsWith(`${headerRoot}.`)
  );
  if (options.comments === 'none' || annotations.length === 0
    || (!hasHeaderAnnotations && !sourceEvents.some(hasIntrinsicNode))) {
    return compacted;
  }

  const replay = compile(compacted.text);
  if (replay.errors.length === 0 && annotationLayout(replay.annotations ?? []) === annotationLayout(annotations)) {
    return compacted;
  }

  if (events !== sourceEvents && minimize(events).text !== minimize(sourceEvents).text) {
    throw new Error('Cannot preserve header or intrinsic node comments when the supplied events differ from the source.');
  }
  // Layout contributes to annotation attachment. Keep authored token offsets when
  // the placement algorithm cannot reconstruct the layout of an intrinsic node.
  const preserved = options.comments === 'all' ? source : maskUnselectedComments(source);
  // The lexer includes CR in a line comment's raw payload. Strip only LF here.
  const text = preserved.replace(/\n+$/u, '');
  return { text: options.trailingNewline && text.length > 0 ? `${text}\n` : text };
}

function hasIntrinsicNode(event: AssignmentEvent): boolean {
  return (topLevelMemberKey(event) !== undefined || topLevelHeaderField(event) !== undefined)
    && (valueHasIntrinsicNode(event.value) || annotationsHaveIntrinsicNode(event.annotations));
}

function valueHasIntrinsicNode(value: Value): boolean {
  if (value.type === 'NodeLiteral') return true;
  if ('attributes' in value && value.attributes.some(attributeHasIntrinsicNode)) return true;
  switch (value.type) {
    case 'TypedValue':
      return valueHasIntrinsicNode(value.value);
    case 'ObjectNode':
      return value.bindings.some(binding => valueHasIntrinsicNode(binding.value) || binding.attributes.some(attributeHasIntrinsicNode));
    case 'ListNode':
    case 'TupleLiteral':
      return value.elements.some(valueHasIntrinsicNode);
    default:
      return false;
  }
}

function attributeHasIntrinsicNode(attribute: Attribute): boolean {
  for (const entry of attribute.entries.values()) {
    if (valueHasIntrinsicNode(entry.value) || entry.attributes.some(attributeHasIntrinsicNode)) return true;
  }
  return false;
}

function annotationsHaveIntrinsicNode(annotations: ReadonlyMap<string, AttributeEntry> | undefined): boolean {
  for (const entry of annotations?.values() ?? []) {
    if (valueHasIntrinsicNode(entry.value) || annotationsHaveIntrinsicNode(entry.annotations)) return true;
  }
  return false;
}

function annotationLayout(annotations: readonly AnnotationRecord[]): string {
  return JSON.stringify(annotations.map(({raw, target, placement}) => [raw, target, placement]));
}

function maskUnselectedComments(source: string): string {
  const chunks: string[] = [];
  let offset = 0;
  for (const token of tokenize(source, { includeComments: true }).tokens) {
    if (!isCommentToken(token) || (token.comment?.channel !== 'plain' && token.comment?.channel !== 'host')) continue;
    const { start, end } = token.span;
    chunks.push(source.slice(offset, start.offset));
    chunks.push(source.slice(start.offset, end.offset).replace(/[^\r\n]/g, ' '));
    offset = end.offset;
  }
  chunks.push(source.slice(offset));
  return chunks.join('');
}

function compactWithAnnotations(
  aes: readonly AssignmentEvent[],
  source: string,
  annotations: readonly AnnotationRecord[],
  options: CompactOptions = {},
): CompactResult {
  const comments = collectComments(source, annotations, options.comments ?? 'semantic');
  if (comments.length === 0) return minimize(aes, options);
  const { header, body, structuredHeader } = documentBindings(aes);
  const commentsByPath = new Map<string, { comment: PreservedComment; index: number }[]>();
  comments.forEach((comment, index) => {
    if (comment.targetPath === undefined || !comment.placement) return;
    const entry = { comment, index };
    const group = commentsByPath.get(comment.targetPath);
    if (group) group.push(entry);
    else commentsByPath.set(comment.targetPath, [entry]);
  });
  const lines: string[] = [];
  let commentIndex = 0;
  const used = new Set<number>();

  for (const [index, binding] of [...header, ...body].entries()) {
    const { event } = binding;
    const eventPath = formatPath(event.path);
    while (commentIndex < comments.length && comments[commentIndex]!.offset < event.span.start.offset) {
      if (used.has(commentIndex) || comments[commentIndex]!.targetPath === eventPath) {
        commentIndex += 1;
        continue;
      }
      lines.push(renderComment(comments[commentIndex]!.raw));
      commentIndex += 1;
    }

    if (structuredHeader && index === 0) lines.push('aeon:header={');

    const attached = commentsByPath.get(eventPath) ?? [];
    const leading = attached.filter(({ comment }) => comment.placement?.before === 'key' && !comment.placement.after);
    for (const { comment, index } of leading) {
      lines.push(renderComment(comment.raw));
      used.add(index);
    }

    const rendered = renderMinimizedBinding(binding, index < header.length && !structuredHeader);
    const placeable = attached.filter(({ index }) => !used.has(index));
    for (const { index } of placeable) {
      used.add(index);
    }
    lines.push(renderBindingWithComments(rendered, placeable.map(({ comment }) => comment)));
    if (structuredHeader && index === header.length - 1) lines.push('}');
  }

  while (commentIndex < comments.length) {
    if (used.has(commentIndex)) {
      commentIndex += 1;
      continue;
    }
    lines.push(renderComment(comments[commentIndex]!.raw));
    commentIndex += 1;
  }

  const text = lines.join('\n');
  return {
    text: options.trailingNewline && text.length > 0 ? `${text}\n` : text,
  };
}

function collectComments(
  source: string,
  annotations: readonly AnnotationRecord[],
  mode: CompactCommentMode,
): readonly PreservedComment[] {
  if (mode === 'none') {
    return [];
  }

  const semantic = annotations
    .filter((annotation) => annotation.target.kind === 'path')
    .map((annotation) => {
      const placement = compactPlacement(annotation.placement);
      const comment: PreservedComment = {
        raw: annotation.raw,
        offset: annotation.span.start.offset,
        form: annotation.form,
        targetPath: annotation.target.kind === 'path' ? annotation.target.path : '',
        ...(placement ? { placement } : {}),
      };
      return comment;
    });

  const lexed = tokenize(source, { includeComments: true });
  if (lexed.errors.length > 0) {
    return semantic;
  }

  const plain = mode === 'all'
    ? lexed.tokens
    .filter(isCommentToken)
      .filter((token) => token.comment?.channel === 'plain' || token.comment?.channel === 'host')
    .map((token) => ({
      raw: token.value,
      offset: token.span.start.offset,
        form: token.comment?.form ?? (token.type === TokenType.LineComment ? 'line' : 'block'),
      } satisfies PreservedComment))
    : [];

  return [...semantic, ...plain]
    .sort((left, right) => left.offset - right.offset);
}

function compactPlacement(
  placement: AnnotationRecord['placement'],
): PreservedComment['placement'] | undefined {
  if (!placement) {
    return undefined;
  }
  const after = compactPlacementPart(placement.after);
  const before = compactPlacementPart(placement.before);
  if (!after && !before) {
    return undefined;
  }
  return {
    ...(after ? { after } : {}),
    ...(before ? { before } : {}),
  };
}

function compactPlacementPart(
  part: NonNullable<AnnotationRecord['placement']>['after'],
): CompactPlacementPart | undefined {
  switch (part) {
    case 'key':
    case 'attributes':
    case 'datatype-colon':
    case 'datatype':
    case 'equals':
    case 'value':
      return part;
    case 'attribute-marker':
    case 'attribute-open':
    case 'attribute-key':
    case 'attribute-datatype-colon':
    case 'attribute-datatype':
    case 'attribute-equals':
    case 'attribute-value':
    case 'attribute-separator':
    case 'attribute-close':
      return 'attributes';
    case 'node-open':
    case 'node-tag':
    case 'node-datatype-colon':
    case 'node-datatype':
    case 'node-children-open':
    case 'node-child-value':
      return 'value';
    default:
      return undefined;
  }
}

function isCommentToken(token: Token): boolean {
  return token.type === TokenType.LineComment || token.type === TokenType.BlockComment;
}

function renderComment(raw: string): string {
  return raw.trim();
}

function renderBindingWithComments(rendered: string, comments: readonly PreservedComment[]): string {
  if (comments.length === 0) {
    return rendered;
  }

  const landmarks = renderedLandmarks(rendered);
  const insertions = comments
    .map((comment, order) => {
      const offset = insertionOffset(comment, landmarks);
      return offset == null ? null : { comment, offset, order };
    })
    .filter((insertion): insertion is { readonly comment: PreservedComment; readonly offset: number; readonly order: number } => insertion !== null)
    .sort((left, right) => right.offset - left.offset || right.order - left.order);

  let out = rendered;
  for (const insertion of insertions) {
    out = insertComment(out, insertion.offset, insertion.comment);
  }
  return out;
}

function insertionOffset(comment: PreservedComment, landmarks: readonly RenderedLandmark[]): number | null {
  const placement = comment.placement;
  if (!placement) {
    return null;
  }
  if (placement.after) {
    return landmarks.find((landmark) => landmark.part === placement.after)?.end ?? null;
  }
  if (placement.before) {
    return landmarks.find((landmark) => landmark.part === placement.before)?.start ?? null;
  }
  return null;
}

function insertComment(rendered: string, offset: number, comment: PreservedComment): string {
  const raw = renderComment(comment.raw);
  const before = rendered.slice(0, offset);
  const after = rendered.slice(offset);
  if (offset === 0) {
    return `${raw}\n${rendered}`;
  }
  if (comment.form === 'line') {
    if (after.length === 0) {
      return `${before} ${raw}`;
    }
    return `${before} ${raw}\n${after}`;
  }
  const leftSpace = before.endsWith(' ') || before.length === 0 ? '' : ' ';
  const rightSpace = after.startsWith(' ') || after.length === 0 ? '' : ' ';
  return `${before}${leftSpace}${raw}${rightSpace}${after}`;
}

function renderedLandmarks(rendered: string): readonly RenderedLandmark[] {
  const lexed = tokenize(rendered, { includeComments: false });
  if (lexed.errors.length > 0) {
    return [];
  }
  const tokens = lexed.tokens.filter((token) => token.type !== TokenType.EOF);
  const topLevel = topLevelTokens(tokens);
  const equals = topLevel.find((token) => token.type === TokenType.Equals);
  if (!equals) {
    return [];
  }
  const key = keyLandmark(rendered, topLevel, equals.span.start.offset);
  const attributes = findAttributesLandmark(tokens, topLevel, key.end, equals.span.start.offset);
  const datatypeColon = rendered.startsWith('aeon:')
    ? undefined
    : topLevel.find((token) =>
      token.type === TokenType.Colon
      && token.span.start.offset >= (attributes?.end ?? key.end)
      && token.span.end.offset <= equals.span.start.offset
    );
  const datatype = datatypeColon ? findDatatypeLandmark(tokens, datatypeColon.span.end.offset, equals.span.start.offset) : undefined;
  const valueStart = tokens.find((token) => token.span.start.offset > equals.span.end.offset)?.span.start.offset ?? equals.span.end.offset;
  return [
    key,
    ...(attributes ? [attributes] : []),
    ...(datatypeColon ? [{ part: 'datatype-colon' as const, start: datatypeColon.span.start.offset, end: datatypeColon.span.end.offset }] : []),
    ...(datatype ? [datatype] : []),
    { part: 'equals' as const, start: equals.span.start.offset, end: equals.span.end.offset },
    { part: 'value' as const, start: valueStart, end: rendered.length },
  ];
}

function keyLandmark(rendered: string, tokens: readonly Token[], equalsOffset: number): RenderedLandmark {
  if (rendered.startsWith('aeon:')) {
    const at = rendered.indexOf('@');
    const end = at !== -1 && at < equalsOffset ? at : equalsOffset;
    return { part: 'key', start: 0, end };
  }
  const first = tokens[0];
  return {
    part: 'key',
    start: first?.span.start.offset ?? 0,
    end: first?.span.end.offset ?? 0,
  };
}

function findAttributesLandmark(
  tokens: readonly Token[],
  topLevel: readonly Token[],
  afterOffset: number,
  beforeOffset: number,
): RenderedLandmark | undefined {
  const at = topLevel.find((token) =>
    token.type === TokenType.At
    && token.span.start.offset >= afterOffset
    && token.span.end.offset <= beforeOffset
  );
  if (!at) {
    return undefined;
  }
  const nextHeadPart = topLevel.find((token) =>
    token.span.start.offset > at.span.start.offset
    && token.span.start.offset <= beforeOffset
    && (token.type === TokenType.Colon || token.type === TokenType.Equals)
  );
  const end = nextHeadPart
    ? tokens.filter((token) => token.span.end.offset <= nextHeadPart.span.start.offset).at(-1)?.span.end.offset ?? at.span.end.offset
    : at.span.end.offset;
  return { part: 'attributes', start: at.span.start.offset, end };
}

function findDatatypeLandmark(
  tokens: readonly Token[],
  afterOffset: number,
  beforeOffset: number,
): RenderedLandmark | undefined {
  const datatypeTokens = tokens.filter((token) =>
    token.span.start.offset >= afterOffset
    && token.span.end.offset <= beforeOffset
    && token.type !== TokenType.Equals
  );
  const first = datatypeTokens[0];
  const last = datatypeTokens.at(-1);
  if (!first || !last) {
    return undefined;
  }
  return { part: 'datatype', start: first.span.start.offset, end: last.span.end.offset };
}

function topLevelTokens(tokens: readonly Token[]): readonly Token[] {
  const result: Token[] = [];
  let depth = 0;
  for (const token of tokens) {
    if (depth === 0) {
      result.push(token);
    }
    depth += depthDelta(token);
    if (depth < 0) {
      depth = 0;
    }
  }
  return result;
}

function depthDelta(token: Token): number {
  switch (token.type) {
    case TokenType.LeftBrace:
    case TokenType.LeftBracket:
    case TokenType.LeftParen:
    case TokenType.LeftAngle:
      return 1;
    case TokenType.RightBrace:
    case TokenType.RightBracket:
    case TokenType.RightParen:
    case TokenType.RightAngle:
      return -1;
    default:
      return 0;
  }
}
