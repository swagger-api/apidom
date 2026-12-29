# @swagger-api/apidom-converter

`apidom-converter` is a package that facilitates conversion of API specifications.

## Installation

You can install this package via [npm CLI](https://docs.npmjs.com/cli) by running the following command:

```sh
 $ npm install @swagger-api/apidom-converter
```

## Usage

```js
import convert, { convertApiDOM } from '@swagger-api/apidom-converter';
import { parse } from '@swagger-api/apidom-reference';

// local files are read only when FileResolver's fileAllowList allows them (it allows none by default)
const resolverOpts = { fileAllowList: ['/home/user/**'] };

// convert a document by URI
const parseResult = await convert('/home/user/openapi.yaml', {
  resolve: { resolverOpts },
  convert: {
    targetMediaType: 'application/vnd.oai.openapi+json;version=3.0.3',
  },
});

// or convert an already parsed document
const parsed = await parse('/home/user/openapi.yaml', { resolve: { resolverOpts } });
const converted = await convertApiDOM(parsed, {
  resolve: { baseURI: '/home/user/openapi.yaml', resolverOpts },
  convert: {
    targetMediaType: 'application/vnd.oai.openapi+json;version=3.0.3',
  },
});
```

Both functions return a `ParseResultElement`. The converted document is its `api`. Changes that lose or move
information are reported as annotations (see [Warnings](#warnings)).

When no strategy can convert the document, `UnmatchedConvertStrategyError` is thrown. Errors raised during
the conversion are wrapped in `ConvertError` (the original error is available as `cause`).

## Strategies

The strategy is selected from the source and target media types (`convert.sourceMediaType`,
`convert.targetMediaType`); when the source media type is not given, it is detected from the document.

### openapi-3-1-to-openapi-3-0-3

Converts an OpenAPI 3.1.x document to OpenAPI 3.0.3.

### json-schema-2020-12-to-openapi-3-0

Converts an OpenAPI 3.0.x document (3.0.0 to 3.0.4) whose schemas use JSON Schema 2020-12 (or another JSON Schema
dialect, such as Draft 7 or 2019-09) into a document whose schemas are valid OpenAPI 3.0 Schema Objects. The target
is any OpenAPI 3.0.x media type; the output's `openapi` field is set to the target version.

- Schemas in the document and in externally referenced files are converted. External references are inlined at
  each use, so the converted document is self-contained (apart from circular references, see below).
- Constructs with an OpenAPI 3.0 equivalent are rewritten, for example `const` to `enum`, `type` arrays to
  `nullable` or `anyOf`, numeric `exclusiveMinimum`/`exclusiveMaximum` to their boolean form, `examples` to
  `example`, `if`/`then`/`else` and `dependentRequired`/`dependentSchemas` to `anyOf`/`oneOf`/`allOf`, and
  `$ref` to an `$anchor` or `$id` to a JSON Pointer reference.
- Keywords without an OpenAPI 3.0 equivalent that hold schemas (for example `$defs`, `prefixItems`,
  `patternProperties`, `unevaluatedProperties`) are moved to `x-conversion-<keyword>` extensions. An array
  schema without `items` (also after its tuple `items` or `prefixItems` were moved) gets `items: {}`, which
  OpenAPI 3.0 requires. Other
  unsupported keywords (for example `$schema`, `$comment`, `contentEncoding`, or annotations of custom
  vocabularies) are removed.
- Keywords next to a `$ref`, which OpenAPI 3.0 ignores, keep applying: the `$ref` moves into `allOf` together
  with the validation keywords, while annotations and extensions stay on the schema. A `$ref` with validation
  keywords next to it marks the schema for conversion; a `$ref` with only annotations (for example
  `description`) is valid OpenAPI 3.0 and is moved only when the schema is converted for another reason.
- Schemas that are already valid OpenAPI 3.0 Schema Objects are left unchanged.
- Example Object `externalValue` and Link Object `operationRef` are left unchanged and are not fetched.
- Relative URLs in inlined content keep pointing where they did in their own file: `$ref`, `externalValue` and
  `operationRef` are resolved against that file, and so is a relative Server Object `url` (relative to the document
  containing the Server Object, as OpenAPI 3.0.4 specifies). A server URL on the same host as the entry document
  stays relative to it; absolute URLs and URLs starting with a server variable are kept.

```js
import convert from '@swagger-api/apidom-converter';

const parseResult = await convert('/home/user/openapi.yaml', {
  resolve: { resolverOpts: { fileAllowList: ['/home/user/**'] } },
  convert: {
    sourceMediaType: 'application/vnd.oai.openapi+yaml;version=3.0.3',
    targetMediaType: 'application/vnd.oai.openapi+json;version=3.0.3',
  },
});
```

#### External references

External references are fetched with the resolvers configured in `resolve.resolvers`. HTTP(S) URLs are
restricted by the `convert.httpAllowList` option: a list of RegExps or minimatch globs matched against each URL,
including every redirect (in Node.js). The default allows any HTTPS URL and no plain HTTP URL. It replaces any
`urlAllowList` set on the HTTP resolvers (in `resolve.resolverOpts` or on a resolver instance). Local files follow
`FileResolver`'s `fileAllowList`. An external reference that cannot be resolved fails the conversion with
`ConvertError`. Referenced content must be a JSON or YAML object.

```js
await convert('/home/user/openapi.yaml', {
  resolve: { resolverOpts: { fileAllowList: ['/home/user/**'] } },
  convert: {
    targetMediaType: 'application/vnd.oai.openapi+json;version=3.0.3',
    httpAllowList: ['https://schemas.example.com/**'],
  },
});
```

#### Circular references

Circular references are handled by the `dereference.circular` option, with the same meaning and default as
in [apidom-reference](https://github.com/swagger-api/apidom/tree/main/packages/apidom-reference):

- `'ignore'` (default) - a circular reference into an external file is left as a `$ref` to that file, and a
  `circular-reference` warning is reported for it. The referenced schema is **not** converted, and with file system
  input the `$ref` holds a local path.
- `'replace'` - every circular occurrence is replaced by the result of `dereference.circularReplacer`, for
  example a `$ref` to the original location.
- `'error'` - the conversion fails with `ConvertError`.

```js
import { ObjectElement, toValue } from '@swagger-api/apidom-core';

await convert('/home/user/openapi.yaml', {
  resolve: { resolverOpts: { fileAllowList: ['/home/user/**'] } },
  convert: { targetMediaType: 'application/vnd.oai.openapi+json;version=3.0.3' },
  dereference: {
    circular: 'replace',
    circularReplacer: (refElement) => {
      const ref = toValue(refElement.meta.get('$ref'));
      const uri = toValue(refElement.meta.get('uri'));
      const hashIndex = ref.indexOf('#');
      return new ObjectElement({ $ref: hashIndex === -1 ? uri : `${uri}${ref.slice(hashIndex)}` });
    },
  },
});
```

#### Known limitations

- Keywords moved to `x-conversion-<keyword>` no longer validate, so the converted schema usually accepts values
  the original rejects. Inside `not`, the `if` of a conditional or a `oneOf`, a moved keyword can instead make the
  converted schema reject values the original accepts.
- External references are inlined at each use. A schema referenced from several places is copied to each of
  them; it is not added to `components.schemas`.
- A `discriminator` whose schemas come from external files may stop working after inlining
  (`discriminator-inlined`, `discriminator-mapping-external` warnings).
- A relative `$ref` is resolved against the location of its file, not against an enclosing `$id`
  (`id-base-mismatch` warning).
- A `$ref` to an `$anchor` or `$id` is rewritten to a JSON Pointer only within the same document. A reference to
  an anchor in another file, such as `schemas.json#pet`, fails the conversion with `ConvertError`.
- A reference from an external file into a keyword that was moved in the converted document (for example into
  `$defs`) does not resolve (`unresolved-reference` warning).
- Schemas that are reachable only through references into `x-*` extensions or other non-schema locations are not
  converted.
- Schemas of older JSON Schema drafts (Draft 4, 6, 7, 2019-09) are converted with the same rules as 2020-12. Where
  a draft means something else, the 2020-12 meaning is used: keywords next to `$ref` apply (Draft 4 to 7 ignore
  them), Draft 4 `id` is removed without being used as an identifier, and a `$id` that is only a fragment
  (`"#foo"`, an anchor in Draft 6 and 7) is not used as an anchor.
- `$dynamicRef` and `$dynamicAnchor` are removed, so dynamic references no longer apply (`dropped-keyword`
  warning).
- A schema is converted when it or its document declares `$schema`, `jsonSchemaDialect` or `openapi: 3.1.x`, or
  when it uses a construct OpenAPI 3.0 does not allow. Otherwise it is treated as OpenAPI 3.0. For example, in an
  external file without `$schema`, `{ "$ref": "...", "description": "..." }` loses `description` when it is
  inlined, because OpenAPI 3.0 ignores the siblings of `$ref`.
- A schema that has both a keyword to move (for example `$defs`) and an `x-conversion-<keyword>` extension of the
  same name fails the conversion with `ConvertError`.

### json-schema-2020-12-to-openapi-2

Converts an OpenAPI 2.0 document whose schemas use JSON Schema 2020-12 (or another JSON Schema dialect, such as Draft
7 or 2019-09) into a document whose schemas are valid OpenAPI 2.0 Schema Objects. Source and target are OpenAPI 2.0
media types; `swagger` stays `"2.0"`.

```js
import convert from '@swagger-api/apidom-converter';

const parseResult = await convert('/home/user/swagger.yaml', {
  resolve: { resolverOpts: { fileAllowList: ['/home/user/**'] } },
  convert: {
    sourceMediaType: 'application/vnd.oai.openapi+yaml;version=2.0',
    targetMediaType: 'application/vnd.oai.openapi+json;version=2.0',
  },
});
```

It works like [json-schema-2020-12-to-openapi-3-0](#json-schema-2020-12-to-openapi-3-0): schemas in the document and
in external files are converted, external references (schemas, Parameters, Responses, Path Items) are inlined at
each use, `$ref`s to `$anchor`s and `$id`s become JSON Pointers, and the [external references](#external-references)
and [circular references](#circular-references) options and the [known limitations](#known-limitations) apply
in the same way (except that a moved keyword can't make the schema stricter: `not`, `oneOf` and `if` are moved
themselves). Only
Schema Objects are converted: in OpenAPI 2.0 these are `definitions`, and the `schema` of body Parameters and
Responses. Non-body Parameters, Headers and Items Objects are left as they are.

OpenAPI 2.0 has fewer Schema Object keywords than OpenAPI 3.0, so these rules differ:

- `null`: OpenAPI 2.0 has no `nullable` and no `"null"` type. `type: [X, "null"]` becomes `type: X` with the
  `x-nullable: true` extension, which many OpenAPI 2.0 tools read (`nullable-extension` warning). JSON Schema
  validators ignore `x-nullable`, so for them the converted schema no longer accepts `null`: this is the one case
  where the converted schema is stricter than the original. A schema that accepts only `null` becomes
  `{ "enum": [null], "x-nullable": true }`.
- A `type` list with several types (besides `null`) has no OpenAPI 2.0 form and is moved to `x-conversion-type`; the
  schema then accepts every type.
- `anyOf`, `oneOf` and `not` don't exist in OpenAPI 2.0 and are moved to `x-conversion-<keyword>`. So are
  `if`/`then`/`else` (together) and `dependentRequired`, `dependentSchemas` and `dependencies`, which the OpenAPI 3.0
  strategy folds into those keywords.
- A schema that accepts no value (a `false` subschema, an empty `enum`, a `const: null` the `type` excludes) becomes
  `{ "allOf": [{ "type": "string" }, { "type": "number" }] }`.
- Tuples (`prefixItems`, Draft 4 `items` arrays) are moved as in OpenAPI 3.0, and array schemas without `items`
  get `items: {}`. `writeOnly` and `deprecated` are removed.
- A schema with `discriminator` keeps the keywords next to its `$ref`, and only the `$ref` moves into `allOf`:
  OpenAPI 2.0 requires the discriminator property to be defined and required in the schema that has the
  `discriminator`.

## Warnings

Warnings are `AnnotationElement`s with the `warning` class, appended to the returned `ParseResultElement`. Each
has a `code` attribute. The `json-schema-2020-12-to-openapi-3-0` and `json-schema-2020-12-to-openapi-2` strategies
report these codes:

| Code | Meaning |
|---|---|
| `dropped-keyword` | A keyword without an equivalent in the target version was removed. |
| `moved-keyword` | A keyword was moved to an `x-conversion-<keyword>` extension. |
| `nullable-extension` | OpenAPI 2.0 only: `null` is allowed through `x-nullable`, which JSON Schema validators ignore. |
| `examples-truncated` | `examples` had several entries; only the first was kept as `example`. |
| `example-replaced` | A different `example` was replaced by the first entry of `examples`. |
| `discriminator-inlined` | A schema used with `discriminator` came from an external file and was inlined. |
| `discriminator-mapping-external` | OpenAPI 3.0 only: a `discriminator.mapping` target is external and was not converted. |
| `circular-reference` | A circular `$ref` points to an external file, which is not converted (`dereference.circular: 'ignore'`). |
| `unresolved-reference` | An internal `$ref` of the converted document does not resolve. |
| `id-base-mismatch` | A relative `$ref` is resolved against its document's location, but its `$id` base would resolve it to another URI. |

Warnings about content of external files name the reference URI in their message.

```js
import { toValue } from '@swagger-api/apidom-core';

const warnings = parseResult.annotations.filter((annotation) => annotation.classes.includes('warning'));
const codes = warnings.map((warning) => toValue(warning.attributes.get('code')));
```
