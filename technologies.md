# AEON technologies in aeon-tonics

Package entries cover public operations and the other tonics they call.
Workflow entries cover the steps in each example. SANSA.address includes
handling address literals. Editing an AES path alone does not invoke SANSA.mutate.

## [starter-tonic](packages/foundations/starter-tonic/)

- AEON
- AEON header
- AES
- SANSA.address
- minizer

## [Titonic](packages/foundations/titonic/)

- AEON
- AEON header
- AES
- SANSA.address
- SANSA.resolve
- minizer

## [minizer](packages/export/minizer/)

- AEON
- AEON header
- AES
- SANSA.address

## [compactor](packages/export/compactor/)

- AEON
- AEON header
- AEON Annotation Stream
- AES
- minizer

## [mode-converter](packages/export/mode-converter/)

- AEON
- AEON header
- AES
- SANSA.address
- minizer

## [prettifier](packages/export/prettifier/)

- AEON
- AEON header
- AES
- SANSA.address
- minizer

## [fmt-and-annotation-payload](packages/annotation/fmt-and-annotation-payload/)

- &ND
- AEON
- AEON Annotation Stream
- AES
- fmt-and-model

## [fmt-and-model](packages/document/fmt-and-model/)

- &ND
- AEON
- AEON header
- AES
- and-core
- minizer

## [fmt-and-editor](packages/document/fmt-and-editor/)

- &ND
- AEON
- AES
- fmt-and-model

## [aes-diff](packages/llm-tools/aes-diff/)

- AEON
- AEON header
- AES
- TELEX

## [aeon-search](packages/llm-tools/aeon-search/)

- AEON
- AES

## [aeon-graph](packages/llm-tools/aeon-graph/)

- AEON
- AES

## [aeon-lint](packages/llm-tools/aeon-lint/)

- AEON
- AES
- aeon-graph

## [aeon-guard](packages/llm-tools/aeon-guard/)

- AEON
- AES
- aeon-graph
- aeon-lint

## [aeon-edit](packages/llm-tools/aeon-edit/)

- AEON
- AEON header
- AES
- TELEX
- SANSA.address
- Titonic
- aes-diff
- compactor
- minizer
- mode-converter
- prettifier
- signed-ledger

## [aeon-apply](packages/llm-tools/aeon-apply/)

- AEON
- AEON header
- AES
- aes-diff
- minizer
- signed-ledger

## [aeon-verify](packages/llm-tools/aeon-verify/)

- AEON
- AES
- signed-ledger

## [signed-ledger (aeon-ledger CLI)](packages/provenance/signed-ledger/)

- aeon.ledger.entry
- aeon.ledger.key

## [Temporal reference resolver (AEON temporal claims probe)](packages/temporal/reference-resolver/)

- AEON

## [apply workflow (example)](examples/apply-workflow/)

- AEON
- AES
- aeon-apply
- aeon-edit
- aes-diff

## [diff-edit workflow (example)](examples/diff-edit-workflow/)

- AEON
- AES
- aeon-edit
- aes-diff

## [fmt-and-annotation-payload workflow (example)](examples/fmt-and-annotation-payload-workflow/)

- &ND
- AEON
- AEON Annotation Stream
- AES
- fmt-and-annotation-payload
- fmt-and-model

## [fmt-and-editor workflow (example)](examples/fmt-and-editor-workflow/)

- &ND
- AEON
- AES
- fmt-and-editor
- fmt-and-model

## [fmt-and-model workflow (example)](examples/fmt-and-model-workflow/)

- &ND
- AEON
- AES
- fmt-and-model

## [guard-apply-blocked workflow (example)](examples/guard-apply-blocked-workflow/)

- AEON
- AES
- aeon-apply
- aeon-guard
- aes-diff

## [guard-apply workflow (example)](examples/guard-apply-workflow/)

- AEON
- AES
- aeon-apply
- aeon-guard
- aes-diff

## [guard-decide workflow (example)](examples/guard-decide-workflow/)

- AEON
- AES
- aeon-guard

## [guard workflow (example)](examples/guard-workflow/)

- AEON
- AES
- aeon-guard

## [search-graph-lint workflow (example)](examples/search-graph-lint-workflow/)

- AEON
- AES
- aeon-graph
- aeon-lint
- aeon-search
