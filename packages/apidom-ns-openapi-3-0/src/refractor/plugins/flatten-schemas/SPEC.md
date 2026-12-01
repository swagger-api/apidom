---
id: openapi-flatten-schemas
type: module-design
status: draft
title: OpenAPI flatten-schemas refractor plugin
parent: apidom-architecture
depends-on: [apidom-core]
---

## Responsibility

`refractorPluginFlattenSchemas({ skipMatches, flattenComposedSchemas })`, exported by apidom-ns-openapi-2, -3-0, -3-1 and -3-2, is the ApiDOM version of swagger-parser's `flatten` option (`InlineModelResolver`). It moves inline schemas to named definitions (`components/schemas` in OAS 3, `definitions` in OAS 2) and replaces them with references. Tools that need every model schema to have a name use it, for example code generators. It is opt-in like every refractor plugin, does no I/O and is idempotent. Resolving external references first is the job of apidom-reference (`flatten`).

## Contract

- It runs once, when the root element (`SwaggerElement`, `OpenApi3_xElement`) is left. Refracting a fragment changes nothing.
- What is extracted, and the names (`title`, else `inline_response_<code>`, `<path>_body`, `<parameter name>`, `<Parent>_<property>`, `<Model>_inner`, with `_<n>` added on collision), follow swagger-parser: the v3 module for OAS 3.x, the 1.x module for OAS 2.0. Operations are read in swagger-core's order. That order decides the collision suffixes. Only the operations under `paths` and the component schemas / definitions are walked.
- Existing references are never resolved or followed. Structurally identical extracted schemas (same `toValue`) share one definition unless `skipMatches` is set.
- Internal references (`$ref`, and in OAS 3 `discriminator.mapping`) that pointed at or into a moved schema are rewritten to its new location. This also covers a schema dropped in favour of an identical one.

## Decisions

- One OAS 3.x core (`flattenSchemas` + `FlattenSchemasAdapter`) lives in ns-openapi-3-0, and 3-1/3-2 supply only an adapter: the reference element (3.0 `ReferenceElement` with `referenced-element: schema`, 3.1+ `SchemaElement` with `$ref`) and the operations (3.2 adds `query`, then `additionalOperations`). The core reads schemas through generic `ObjectElement` access, so it works for 3.0 Schema and 2020-12 elements alike. A `type` array that contains `object` counts as an object.
- OAS 2.0 has its own port in ns-openapi-2. Its JSON Pointer rewrite helper (`pointers.ts`) is a copy of the 3-0 one, because ns-openapi-2 does not depend on any 3.x namespace.
- Deliberate departures from swagger-parser:
  - Schemas are moved unchanged, with all keywords, meta and source maps, instead of being rebuilt from a field subset.
  - An array parameter registers its items schema, not the array; swagger-parser's version makes the array reference itself.
  - No `fixStringModel`.
  - With `flattenComposedSchemas`, members are named `<key>AllOf_<n>`.
  - `components`/`definitions` are created only when something is extracted.
  - References into moved schemas are rewritten; swagger-parser leaves them broken.
- `camelCaseFlattenNaming` is not offered.

## Known gaps

- Inline schemas outside swagger-parser's walk stay inline: components' responses, request bodies and parameters, path-level parameters, callbacks, webhooks and headers.
- OAS 3.1/3.2: a moved schema with a relative `$id`, or a `$ref` relative to an enclosing `$id`, may resolve differently at its new location.
