---
id: apidom-reference
type: module-design
status: active
title: apidom-reference
parent: apidom-architecture
depends-on: [apidom-core, openapi-flatten-schemas]
---

## Responsibility

Parse, resolve, dereference, bundle and flatten API descriptions: pluggable parse, resolve (filesystem/HTTP), dereference (transclude `$ref`s), bundle and flatten components, with per-specification strategies.

The bundle stage is a pluggable extension point. Every current bundle strategy (OpenAPI 2.0, OpenAPI 3.0, OpenAPI 3.1, OpenAPI 3.2, JSON Schema 2020-12) returns the document unchanged, so nothing produces a compound document yet.

## Boundary

Depends on core and error at the package level; specification support (namespaces and adapters) is wired in per version as strategies and parsers, so a new specification version must be registered here to have its references handled. Must not depend on the language service.

## OpenAPI 2.0 and 3.0 dereference options

Opt-in `dereference.strategyOpts['openapi-3-0']` and `dereference.strategyOpts['openapi-2']` options; defaults keep the behaviour unchanged. The OpenAPI 2.0 strategy has the same `internalScope` and `fragmentTransformer` semantics, applied to Reference Objects, JSON References (`$ref` in Schema Objects) and Path Item `$ref`s; it has no Example or Link options because OpenAPI 2.0 has no Example `externalValue` or Links. The two visitors are separate per-version copies (the repository's pattern for dereference strategies), so a change to one of these options is made in both.

- `internalScope: 'document' | 'entry'` decides what `resolve.internal` / `resolve.external` treat as internal: refs into the document being traversed (default), or only refs into the entry document, so refs internal to external documents count as external.
- `fragmentTransformer({ fragment, document, uri, referencedElementType })` runs on every referenced fragment (Reference Objects and Path Item `$ref`s) before refraction and transclusion. Its result is cached per fragment and element type; that cache is what keeps cycle detection working when a fragment is reached again.
- `dereferenceExamples: false` / `dereferenceLinks: false` skip Example `externalValue` and Link `operationRef` handling entirely.
- Refs a visitor deliberately leaves unresolved (because of `resolve.internal` / `resolve.external`) are shared with nested visitors and never re-resolved by a visitor with a different base URI (an inlined Path Item is traversed again by the outer visitor so the referencing Path Item's own fields are processed). The record lives in visitor state, not element meta, so a caller's document isn't marked when `immutable` is `false`.

## HTTP resolvers

`HTTPResolver` accepts an optional `urlAllowList` (RegExps or minimatch globs, like `FileResolver.fileAllowList`). Undefined means any http(s) URL; an empty list allows none. `canRead` checks the URL, and `HTTPResolverAxios` checks every redirect (Node.js) and still calls a `beforeRedirect` configured in `axiosConfig`. The check is per request, so the list also applies when set per call through `resolve.resolverOpts`, which is copied onto a per-call resolver clone.

## Flatten

`flatten(uri)` / `flattenApiDOM(element)` (strategies `openapi-2`, `openapi-3-0`, `openapi-3-1`, `openapi-3-2`; options `flatten.strategyOpts.skipMatches` / `flattenComposedSchemas`; the `flatten` group is optional in `ReferenceOptions`, so complete option objects written before it existed still type-check) apply the namespaces' [flatten-schemas plugin](../apidom-ns-openapi-3-0/src/refractor/plugins/flatten-schemas/SPEC.md) after inlining the document's external references.

- External references are found among semantic reference elements only (Reference, JSON Reference, Path Item and 3.1+ Schema `$ref`), never in data positions. Each distinct reference is dereferenced on its own with `dereferenceApiDOM`. References inside the external file therefore resolve against that file, which `resolve.internal: false` does not do outside OAS 3.0's `internalScope: 'entry'`. References are the same when their target and everything they carry (sibling keywords, `description`, `summary`) is equal, because that is merged into the transcluded element; the same reference again gets a clone. A 3.1+ Schema `$ref` is resolved against the `$id` of the schemas around it (`resolveSchema$refField`, via `FlattenToolkit.resolveReference`), like the dereference strategies do. Internal references of the entry document are kept, and so are references to resources it embeds (`$id` of 3.1+ Schemas, e.g. URNs and anchors, `FlattenToolkit.resolveIdentifier`). References inside what a reference carries that point into the entry document are made absolute first, because the reference is dereferenced as the root of its own set. A relative URI of the entry is resolved against `url.cwd()`.
- The existing dereference strategies are not changed. A `ReferenceSet` can't be shared across the per-ref calls, because strategies traverse `refSet.rootRef` and look the root up by URI. Each call gets its own: the reference is its root, under a synthetic URI next to the entry's, and the whole entry document is registered under its real URI, cloned when first looked up, so references back into the entry resolve. `dereference.refSet` from the options is ignored for that reason, and so is `dereference.immutable` (always `false` here, on clones). Each run memoizes resolver reads.
- `flattenApiDOM` accepts ApiDOM that is already dereferenced and cyclic: the search for external references visits every element once.
- The plugin (recognized by `pluginName: 'flatten-schemas'`) is removed from `parse.parserOpts.refractorOpts.plugins`, so neither the entry nor external files are flattened before resolution. `flattenApiDOM` works on a clone.
- Circular external references: with `circular: 'ignore'` the cycle stays in memory, and the plugin ends it (see its spec). With `'replace'`, the default `RefElement` that closes a cycle is first replaced by the element transcluded for its target, so the plugin sees the same cycle as under `'ignore'`. The element is found by the target URI: the references collected from the entry document, plus `ref-origin` / `ref-fields` metadata for nested transclusions. RefElements whose target can't be found are left as they are. With a custom `circularReplacer` (`dereference.circularReplacer`, or the one in `strategyOpts` of the strategy used, which takes precedence), nothing is restored: its results are the caller's, even when they are RefElements. A target that is not among the transcluded elements, because it is the end of a chain of references (`Alias` is a `$ref` to `Node`, and `Node` refers to itself), is dereferenced on its own as a reference of the kind that led to the cycle, and put in place of the RefElement. The chain then ends in a schema of its own next to the one the entry's reference was replaced with, which `'ignore'` does not produce.
- Known gaps:
  - References from external files back into the entry document are inlined (the entry's own schema stays too, so it exists twice).
  - Inlined external non-object schemas stay inline at every use.
  - Extracted external schemas get flatten names, not names derived from the reference (unlike swagger-parser's `resolve`).
