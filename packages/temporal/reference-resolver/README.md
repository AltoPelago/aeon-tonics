# Temporal reference resolver

`@aeon-tonics/temporal-reference-resolver` is an executable design probe for
AEON temporal claims. It is deliberately downstream of Core.

The resolver reports profile admission, authority assessment, and mapping
cardinality separately. It never treats a timezone gap as invalid syntax,
silently chooses a side of an overlap, infers an offset from `-00:00`, or
assumes that lexical `Z` proves an unsmeared source clock.

The exported authorities are small, pinned conformance fixtures rather than
production databases:

- `ietf:leap-seconds.list@2017-01-01-fixture` covers the 2016 positive leap;
- `iana:tzdb@2025b-fixture` covers Melbourne's 2025 gap and overlap windows;
- `google:leap-smear@linear-24h-fixture` exercises a named smear boundary.

Applications must supply maintained authority data before using the same API
shape for production resolution. The test profiles are conformance probes, not
default policy recommendations.

## Shared WTC CTS

The explicit `resolveWtc` operation accepts a trusted, versioned timezone
authority and returns the original claim alongside its raw mapping, offset
agreement, projection and policy disposition. A provider supplies sorted
UTC transitions, exact offset seconds and coverage for the requested zone,
including the UTC guard interval needed for civil mappings at the coverage
edges. The operation uses the supplied rules without consulting the host
timezone database. GP behavior stays on `resolveTemporalClaim`; it preserves
authored `-00:00` and leaves the instant unresolved by default.

`materializeWtcGap` requires a confirmed zone gap and the same authority pin.
Boundary transformations use the requested fractional scale. `exportWtc`
returns an outbound value and authority metadata alongside a source envelope,
and reports losses explicitly when the caller authorizes them.

Run the shared [WTC CTS preparation corpus](https://github.com/aeonite-org/aeonite-cts/tree/0b923809b1f61b31835a747262655fe489f10ca9/cts/wtc-zone-resolution/v1)
from the package directory. Check out CTS at `0b923809b1f61b31835a747262655fe489f10ca9`,
build the AEON TypeScript packages, and use the GP schema from aeonite-specs
`f958bd38306d651110553e38ec7d188a54f13b79`. The command needs Node 22 or later, `tar`, and `zic`.

```sh
npm run --silent test:wtc-cts -- "$CTS_ROOT" "$AEON_TYPESCRIPT_ROOT" "$GP_SCHEMA"
```

`AEON_TYPESCRIPT_ROOT` is the built AEON `implementations/typescript` directory.
`GP_SCHEMA` is `resources/contracts/v1/schemas/aeon.gp.schema.v1.aeon` in the
specification checkout. After building the Tonics package, the equivalent
direct entry point is `node test/wtc-cts.mjs` with the same arguments.

The runner verifies the CTS manifest, catalogue, timezone archives, and GP
schema digests. It compiles the archived timezone sources to bounded TZif data
and reads that data in TypeScript. Transport vectors exercise AEON source
emission and portable AES decoding through Telex, with GP schema validation
through AEOS on the AEOS path. The lookup counter observes the harness's injected timezone provider. The SDK and AEOS entry points receive no resolver callback. Export vectors inspect the serialized Tonic
target separately from the retained authoring envelope. The JSON report
records the Tonics revision, authority digests, and every case verdict.
Transport evidence records its caller-supplied AEON checkout HEAD, dirty
status, and a separate digest of executable workspace `dist` files. Build the
transport packages from a clean checkout before replay to bind a build to its
source revision. The report does not infer build provenance from Git HEAD. Omitting the
two transport arguments reports those six cases as unsupported. The full
run supplies one candidate implementation for
[roadmap #193](https://github.com/AltoPelago/roadmap/issues/193).

### Sun-dial boundary replay

Use the CTS checkout containing the separately pinned Sun-dial manifest:

```sh
npm run --silent test:wtc-cts -- --sun-dial "$CTS_ROOT"
```

The report includes the observed fields checked for each case. This suite has
no transport vectors. The original invocation still runs the 69-case corpus
and uses the AEON TypeScript build and GP schema for its transport cases.

Follow-on gap materialization consumes a resolver-issued assessment and
requires the same authority identity and coverage. To change those inputs,
call the resolver explicitly to obtain a new assessment.
