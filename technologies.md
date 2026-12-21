# AEON technologies in aeon-tonics

Each entry lists the technologies used by that package or workflow.
Canonical AEON includes document reconstruction in aeon-apply. AEON profiles
includes declarations in logs. WTC covers literals and the temporal resolver’s
zone handling. Only the resolver performs zone resolution.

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
- WTC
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
- WTC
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
- and-core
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
- AEON profiles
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
- AEON profiles
- Canonical AEON
- AES
- aes-diff
- minizer
- signed-ledger

## [aeon-verify](packages/llm-tools/aeon-verify/)

- AEON
- AEON header
- AES
- aeon.ledger.keyring
- signed-ledger

## [signed-ledger (aeon-ledger CLI)](packages/provenance/signed-ledger/)

- aeon.ledger.entry
- aeon.ledger.key
- aeon.ledger.keyring

## [Temporal reference resolver (AEON temporal claims probe)](packages/temporal/reference-resolver/)

- AEON
- AEON profiles
- WTC

## [apply workflow (example)](examples/apply-workflow/)

- AEON
- AEON header
- AES
- aeon-apply
- aeon-edit
- aes-diff
- signed-ledger

## [diff-edit workflow (example)](examples/diff-edit-workflow/)

- AEON
- AEON header
- AES
- aeon-edit
- aes-diff
- signed-ledger

## [fmt-and-annotation-payload workflow (example)](examples/fmt-and-annotation-payload-workflow/)

- &ND
- AEON
- AEON Annotation Stream
- and-core
- fmt-and-annotation-payload
- fmt-and-model

## [fmt-and-editor workflow (example)](examples/fmt-and-editor-workflow/)

- &ND
- and-core
- fmt-and-editor
- fmt-and-model

## [fmt-and-model workflow (example)](examples/fmt-and-model-workflow/)

- &ND
- AEON
- AES
- and-core
- fmt-and-model

## [guard-apply-blocked workflow (example)](examples/guard-apply-blocked-workflow/)

- AEON
- AEON header
- AES
- aeon-apply
- aeon-guard
- aes-diff

## [guard-apply workflow (example)](examples/guard-apply-workflow/)

- AEON
- AEON header
- AES
- aeon-apply
- aeon-guard
- aes-diff

## [guard-decide workflow (example)](examples/guard-decide-workflow/)

- AEON
- AEON header
- AES
- aeon-guard

## [guard workflow (example)](examples/guard-workflow/)

- AEON
- AEON header
- AES
- aeon-guard

## [search-graph-lint workflow (example)](examples/search-graph-lint-workflow/)

- AEON
- AEON header
- AES
- aeon-graph
- aeon-lint
- aeon-search

## [WTC transport conformance (tests)](packages/temporal/reference-resolver/test/wtc-cts.mjs)

- AEON
- AEON SDK
- AES
- AEOS
- TELEX
- WTC
