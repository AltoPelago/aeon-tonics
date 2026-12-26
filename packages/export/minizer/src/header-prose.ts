/** Standalone source transform. Pass matching, explicitly selected candidate modules. */
interface Token {
  readonly type: string;
  readonly span: { readonly start: { readonly offset: number }; readonly end: { readonly offset: number } };
}

interface Document {
  readonly inspection: {
    readonly formatId: string | null;
    readonly headerPresent: boolean | null;
    readonly declaredMode: string | null;
    readonly effectiveMode: string | null;
    readonly modeSource: string | null;
    readonly claim: string;
    readonly version: string | null;
  };
  readonly events: readonly unknown[];
  readonly annotations?: readonly { readonly span: unknown }[] | undefined;
}

export interface HeaderProseProviders<D extends Document> {
  readonly lexer: {
    tokenize(source: string, options: { target: 'header-prose'; includeComments: true; includeNewlines: true }):
      { readonly tokens: readonly Token[]; readonly errors: readonly unknown[] };
  };
  readonly core: {
    inspectAeon(source: string): D;
    checkDocumentConformance(doc: D): { readonly code: string } | null;
  };
  readonly aes: {
    adaptTypeScriptAssignmentEventsToPortableAes(events: D['events'], options: {
      includeHeaders: true; headerMapping: 'revised';
    }): { readonly events: readonly unknown[] };
  };
  readonly canonical: {
    canonicalizeHeaderProse(source: string): { readonly ok: true; readonly text: string }
      | { readonly ok: false; readonly error: { readonly code: string } };
  };
}

const before = new Set(['Equals', 'Comma', 'Colon', 'RightBrace', 'RightBracket', 'RightParen']);
const after = new Set(['Equals', 'Comma', 'Colon', 'LeftBrace', 'LeftBracket', 'LeftParen']);
const protectedBoundary = new Set(['LineComment', 'BlockComment', 'Newline', 'EOF', 'Shebang']);

/** Only remove horizontal gaps at punctuation. Preserve spelling, comments and line endings. */
export function minimizeHeaderProse<D extends Document>(
  source: string, { lexer, core, aes, canonical }: HeaderProseProviders<D>,
): { readonly text: string } {
  function inspect(input: string) {
    const doc = core.inspectAeon(input);
    const diagnostic = core.checkDocumentConformance(doc);
    if (diagnostic) throw new Error(diagnostic.code);
    const output = canonical.canonicalizeHeaderProse(input);
    if (!output.ok) throw new Error(output.error.code);
    const { tokens, errors } = lexer.tokenize(input, {
      target: 'header-prose', includeComments: true, includeNewlines: true,
    });
    if (errors.length) throw new Error('Unable to tokenize revised AEON');
    const { formatId, headerPresent, declaredMode, effectiveMode, modeSource, claim, version } = doc.inspection;
    const { events } = aes.adaptTypeScriptAssignmentEventsToPortableAes(doc.events, {
      includeHeaders: true, headerMapping: 'revised',
    });
    const annotations = doc.annotations?.map(({ span: _span, ...annotation }) => annotation);
    const spelling = tokens.map(({ type, span }) => [type, input.slice(span.start.offset, span.end.offset)]);
    return {
      tokens, canonical: output.text,
      evidence: JSON.stringify([formatId, headerPresent, declaredMode, effectiveMode, modeSource, claim, version,
        events, annotations, spelling]),
    };
  }

  const original = inspect(source);
  const parts: string[] = [];
  let offset = 0;
  let previous: Token | undefined;
  for (const token of original.tokens) {
    if (previous && !protectedBoundary.has(previous.type) && !protectedBoundary.has(token.type)
        && (after.has(previous.type) || before.has(token.type))) {
      const end = previous.span.end.offset;
      const start = token.span.start.offset;
      if (end < start && /^[ \t]+$/.test(source.slice(end, start))) {
        parts.push(source.slice(offset, end));
        offset = start;
      }
    }
    previous = token;
  }
  if (!parts.length) return { text: source };
  parts.push(source.slice(offset));
  const text = parts.join('');
  const replay = inspect(text);
  if (original.canonical !== replay.canonical || original.evidence !== replay.evidence) {
    throw new Error('Minimization changed the document');
  }
  return { text };
}
