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

- External references are found among semantic reference elements only (Reference, JSON Reference, Path Item and 3.1+ Schema `$ref`), never in data positions. Each distinct reference is dereferenced on its own with `dereferenceApiDOM`. References inside the external file therefore resolve against that file, which `resolve.internal: false` does not do outside OAS 3.0's `internalScope: 'entry'`. References are the same when their target, everything they carry (sibling keywords, `description`, `summary`) and the `$id` scope they are in (`ancestorsSchemaIdentifiers`) are equal, because that is merged into the transcluded element or resolved against; the same reference again gets a clone. A 3.1+ Schema `$ref` is resolved against the `$id` of the schemas around it (`resolveSchema$refField`, via `FlattenToolkit.resolveReference`), like the dereference strategies do. Internal references of the entry document are kept, and so are references to resources it embeds (`$id` of 3.1+ Schemas, e.g. URNs and anchors, `FlattenToolkit.resolveIdentifier`). Before a reference is dereferenced, it and what it carries are made absolute where they would resolve to another document against the root of its own set than against the entry: references into the entry document, and with a query only. A relative URI of the entry is resolved against `url.cwd()`. References of the entry to the entry itself by URI (`./entry.yaml#/paths/...`), and discriminator mapping values that are such URIs, are first written with a fragment only (outside a schema with an `$id`), because the plugin follows those when a schema moves.
- The existing dereference strategies are not changed. A `ReferenceSet` can't be shared across the per-ref calls, because strategies traverse `refSet.rootRef` and look the root up by URI. Each call gets its own: the reference is its root, under a synthetic URI next to the entry's, and the whole entry document is registered under its real URI, cloned when first looked up, so references back into the entry resolve. `dereference.refSet` from the options is ignored for that reason, and so is `dereference.immutable` (always `false` here, on clones). Each run memoizes resolver reads, per resolver instance: resolvers of one kind share a name, and a fallback must not get the rejection of the resolver before it. The synthetic URI of the root has a random part, so it can't be the URI of a document of the run. What is brought in from an external document is always resolved (`resolve.internal` is `true` for these calls): a reference left in it would mean something else in the entry.
- `flattenApiDOM` accepts ApiDOM that is already dereferenced and cyclic: the search for external references visits every element once, and what a reference carries is compared with a cycle written as the distance to the element it returns to, so a cyclic sibling next to an external reference is no problem.
- The plugin (recognized by `pluginName: 'flatten-schemas'`) is removed from `parse.parserOpts.refractorOpts.plugins`, so neither the entry nor external files are flattened before resolution. `flattenApiDOM` works on a clone.
- Circular external references: with `circular: 'ignore'` the cycle stays in memory, and the plugin ends it (see its spec). With `'replace'`, the default `RefElement` that closes a cycle (meta `uri`: the document of the target, `$ref`: the reference as written) is first replaced by the element the cycle ends at, so the plugin sees the same cycle as under `'ignore'`. That element is the one dereferenced for a reference to the target that has nothing but `$ref`, found by its URI, or by the `$id` it resolves to for a reference without fragment. It is never the result of a reference with siblings (which are not part of the cycle), and not found through `ref-origin` / `ref-fields` metadata, which the dereference strategies overwrite at each hop of a chain of references and which can't tell whether siblings were merged. Any other target is dereferenced on its own, as a reference to a schema when the cycle is inside a Schema (`FlattenToolkit.createSchemaReference`), otherwise as a reference of the kind that led to it, and put in place of the RefElement. That target is a schema of its own, next to the one the entry's reference was replaced with, which `'ignore'` does not produce. A marker for a reference without URI inside a schema with an `$id` (`#`, `#/$defs/Node`) is relative to that resource: it is looked up by the `$id` of the resource around it and the JSON Pointer in the reference, and the resource is dereferenced on its own (without siblings) when the reference to it had some. A RefElement whose target can't be found (an `$id` that no dereferenced schema has) is left as it is. With a custom `circularReplacer` (`dereference.circularReplacer`, or the one in `strategyOpts` of the strategy used, which takes precedence), nothing is restored: its results are the caller's, even when they are RefElements.
- Known gaps:
  - References from external files back into the entry document are inlined (the entry's own schema stays too, so it exists twice).
  - Inlined external non-object schemas stay inline at every use.
  - The `mapping` of a discriminator is not followed by dereferencing, so in what an external document brings in its values are rewritten to references to that document (`/abs/ext.yaml#/components/schemas/Cat`), which leaves an external reference in the flattened document. What the reference carries itself (its siblings) is relative to the entry and is not rewritten.
  - References to the entry by URI inside a schema with an `$id` are not written with a fragment only, which would resolve inside the resource.
  - swagger-parser has no `$id`, `$anchor` or `$self` handling at all (and never leaves a cycle, because it keeps references), so these stay open, as they would be there:
    - a cycle between resources of different `$id` (A contains B, B points back to A) stays cyclic, which a result that must serialize can't have; the plugin leaves it, because it has no base URI to write a reference with;
    - with `circular: 'replace'`, a marker for a named fragment (`$anchor`, `#node`) is not resolved and stays a RefElement;
    - a relative `$id` of an external schema is kept as written, so it identifies another URI once the schema is in the entry document.
  - Schemas inside a schema with an `$id` (3.1+) stay inline: a reference with a fragment only would resolve inside that resource (see the plugin's spec).
  - Extracted external schemas get flatten names, not names derived from the reference (unlike swagger-parser's `resolve`).
