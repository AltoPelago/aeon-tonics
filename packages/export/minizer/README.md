# Revised source minimization

The opt-in `@aeon-tonics/minizer/header-prose` subpath takes the source
document and four matching TypeScript candidate modules. For native event export,
`minimize(aes)` writes normalized prose and a structured revised header when
the events contain prose or intrinsic datatypes. Supply `{ target: 'header-prose' }`
for ambiguous revised events. Legacy events keep their historical grammar.
Use the source API below when the original spelling matters.

~~~js
import { minimizeHeaderProse } from '@aeon-tonics/minizer/header-prose';
import * as lexer from '@altopelago/aeon-lexer';
import * as core from '@altopelago/aeon-core';
import * as aes from '@altopelago/aeon-aes';
import * as canonical from '@altopelago/aeon-canonical';

const source = ':mode = |strict|\nbody : prose = >`  Hello`';
const { text } = minimizeHeaderProse(source, { lexer, core, aes, canonical });
// :mode=|strict|
// body:prose=>`  Hello`
~~~

Only horizontal gaps at selected punctuation can be removed. Lexer offsets
preserve literal spelling, host lines, comments, annotations, indentation
and line endings. Before returning changed text the transform repeats Core
inspection, including the document's own declaration, and checks tokens,
annotation targets, ordered document AES and canonical output for equality.
It throws on invalid input or failed verification. Canonicalization here is
a check on this transform. The returned text retains the source's choice of
header spelling and omitted datatype annotations.

Build the matching AEON TypeScript workspace and point `AEON_ROOT` at its
repository. From the Tonics root, run `node scripts/test-header-prose-minizer.mjs`.
The check stages an isolated sibling layout, runs the package tests, packs
the generated JS, installs the archive offline and exercises the exported
subpath with the selected candidate modules. No export command, formatter,
or other producer automatically selects this API.
