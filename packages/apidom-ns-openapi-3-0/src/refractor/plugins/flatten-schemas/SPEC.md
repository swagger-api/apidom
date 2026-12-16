---
id: openapi-flatten-schemas
type: module-design
status: draft
title: OpenAPI flatten-schemas refractor plugin
parent: apidom-architecture
depends-on: [apidom-core]
---

## Responsibility

`refractorPluginFlattenSchemas({ skipMatches, flattenComposedSchemas })`, exported by apidom-ns-openapi-2, -3-0, -3-1 and -3-2 (apidom-ns-openapi-2 takes `skipMatches` only, see Decisions), is the ApiDOM version of swagger-parser's `flatten` option (`InlineModelResolver`). It moves inline schemas to named definitions (`components/schemas` in OAS 3, `definitions` in OAS 2) and replaces them with references. Tools that need every model schema to have a name use it, for example code generators. It is opt-in like every refractor plugin, does no I/O and is idempotent. Resolving external references first is the job of [apidom-reference](../../../../../apidom-reference/SPEC.md) `flatten`, which recognizes the plugin by `pluginName: 'flatten-schemas'`.

## Contract

- It runs once, when the root element (`SwaggerElement`, `OpenApi3_xElement`) is left. Refracting a fragment changes nothing.
- What is extracted, and the names (`title`, else `inline_response_<code>`, `<path>_body`, `<parameter name>`, `<Parent>_<property>`, `<Model>_inner`, with `_<n>` added on collision), follow swagger-parser: the v3 module for OAS 3.x, the 1.x module for OAS 2.0. Operations are read in swagger-core's order. That order decides the collision suffixes. Only the operations under `paths` and the component schemas / definitions are walked.
- Extensions (`x-*`) of a Paths Object and of a Responses Object are not path items or responses and stay untouched, as in swagger-parser, which keeps them out of the paths and the response map.
- Existing references are never resolved or followed. Structurally identical extracted schemas (same `toValue`) share one definition unless `skipMatches` is set. As in swagger-parser, a schema's signature is taken when it is extracted.
- Deduplication applies only where swagger-parser looks for a match: nested properties, array items with properties, map values, and response schemas. It never applies to the following, so `skipMatches` makes no difference there:
  - request body schemas and parameter schemas themselves (not the items of an array);
  - members of `allOf`/`anyOf`/`oneOf` extracted with `flattenComposedSchemas`;
  - composed array items extracted with `flattenComposedSchemas`.

  Each of these is always stored as its own definition, but its signature is still registered, so a later site that does look for a match can reuse it.
- Cyclic schemas, as left by dereferencing circular references, are flattened into a serializable document. A schema reached again is not extracted a second time; it becomes a `$ref` to its first extraction. Dereferencing transcludes a shallow copy that shares its members with the referenced schema, so a copy and its origin count as the same schema. Signatures write a cycle as the distance to the element it returns to, so identical cyclic schemas still match. A schema with a way back to itself that no extraction rule covers (an array whose items are the array, a map of maps) is extracted at the end, so the document is never left cyclic, wherever the schema is (this pass looks at the whole document, also at what swagger-parser's walk does not, such as the parameters of a Path Item or the components other than schemas; swagger-parser never leaves a cycle, because it keeps references): it is named by where it was first found (`inline_response_<code>`, `<Model>_<path>`, `<path>_body`, else `inline_model`) and every way back becomes a `$ref`. A cyclic component schema is not moved, only its ways back are replaced. Schemas extracted this way are flattened too.
- Internal references (`$ref`, and in OAS 3 `discriminator.mapping`) that pointed at or into a moved schema are rewritten to its new location. This also covers a schema dropped in favour of an identical one: a reference into the dropped schema follows the matching part of the retained schema, also when that part is extracted later. The parts are paired with the shape the retained schema had when it was extracted, which is the shape its signature describes, not the one it has by then.

## Decisions

- One OAS 3.x core (`flattenSchemas` + `FlattenSchemasAdapter`) lives in ns-openapi-3-0, and 3-1/3-2 supply only an adapter: the reference element (3.0 `ReferenceElement` with `referenced-element: schema`, 3.1+ `SchemaElement` with `$ref`) and the operations (3.2 adds `query`, then `additionalOperations`). The core reads schemas through generic `ObjectElement` access, so it works for 3.0 Schema and 2020-12 elements alike. A `type` array that contains `object` counts as an object.
- OAS 2.0 has its own port in ns-openapi-2. Its JSON Pointer rewrite helper (`pointers.ts`) is a copy of the 3-0 one, because ns-openapi-2 does not depend on any 3.x namespace. It lacks the tracking of the parts of a dropped schema: OAS 2.0 flattens the properties of a schema before deduplicating it, so nothing is extracted from a retained schema later, and no failing case is known.
- `flattenComposedSchemas` is an OAS 3.x option only. swagger-parser 1.x, the reference for OAS 2.0, has no such option (its `InlineModelResolver` only has `skipMatches`), so the OAS 2.0 plugin takes `skipMatches` only and never extracts `allOf` members.
- Names are a compatibility contract, so swagger-parser's naming quirks are copied too:
  - With `flattenComposedSchemas`, each member name builds on the previous member's resolved name (`petsAllOf_2`, then `petspetsAllOf_2_3`).
  - Once a media type of a response is a map, the response key gets an `inline_response_map` prefix, which also names the later media types of that response (`inline_response_inline_response_map200`).
- Output was checked against swagger-parser-v3 2.1.49 and swagger-parser 1.0.77 on the unit-test fixtures plus stress cases, comparing every name and every `$ref`. For OAS 3.0 and 2.0, the only differences are the departures below and the key order of `definitions`, which is `HashMap` order in Java.
- Deliberate departures from swagger-parser:
  - Schemas are moved unchanged, with all keywords, meta and source maps, instead of being rebuilt from a field subset.
  - An array parameter registers its items schema, not the array; swagger-parser's version makes the array reference itself.
  - No `fixStringModel`.
  - `components`/`definitions` are created only when something is extracted. Nested properties of extracted schemas are always flattened. swagger-parser skips them when the input has no `components`, an accident of how it initializes the schema map.
  - Names in `$ref`s are URI-encoded (`#/components/schemas/New%20Pet`). swagger-parser writes a raw space, which is not a valid URI.
  - OAS 3.1/3.2 follow the OAS 3.0 rules. swagger-parser's 3.1 flatten extracts no array items or composed schemas, because its type checks don't match the 3.1 model.
  - References into moved schemas are rewritten; swagger-parser leaves them broken.
  - A name is checked again when a schema is stored. swagger-parser chooses it before the schema's own properties are flattened, so a nested schema with the same `title` is overwritten by its parent, which then references itself. Here the parent gets the next free name (`Shared_1`).
  - The array of a map of arrays in a response keeps its `type: array` and constraints: only its `items` is replaced with the reference. swagger-parser replaces the map's `additionalProperties`, turning a map of arrays into a map of objects.
  - Schemas extracted while the component schemas are being flattened are flattened in the same run (OAS 3.x: `RootAllOf_1AllOf_1` for a nested `allOf` with `flattenComposedSchemas`; OAS 2.0: `Pet_thing_inner` for an object in the member of a composed property, whose members stay inline). swagger-parser leaves them for a second run, which would make the plugin not idempotent.
  - Properties of the items of an array component schema are flattened in the same run (`Pets_inner_owner`). swagger-parser extracts the items (`Pets_inner`) but leaves their properties inline until a second run, which would make the plugin not idempotent.
- OAS 3.1/3.2: a schema with an `$id` is a resource of its own, and a reference with only a fragment (`#/components/schemas/X`) resolves inside the resource it is in, so it would dangle. Nothing is extracted from inside such a schema (its properties, items, additionalProperties and composed members stay inline; `FlattenSchemasAdapter.resourceKeyword`). The schema itself can still be extracted, and takes its `$id` with it. A way back to the resource itself from inside it is `$ref: '#'`.
- `camelCaseFlattenNaming` is not offered.

## Known gaps

- Inline schemas outside swagger-parser's walk stay inline: components' responses, request bodies and parameters, path-level parameters, callbacks, webhooks and headers.
- A cycle whose target is outside any resource of its own, but whose way back is inside another one (`$id`), is left as it is, and so is one whose target is inside a resource.
