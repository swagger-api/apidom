import {
  ArrayElement,
  Element,
  NullElement,
  ObjectElement,
  createNamespace,
} from '@swagger-api/apidom-core';
import openApi2Namespace, {
  JSONReferenceElement,
  SchemaElement,
  isJSONReferenceElement,
  isPathItemElement,
  isReferenceElement,
  isSchemaElement,
} from '@swagger-api/apidom-ns-openapi-2';

import { defineProfile } from '../json-schema-downgrade/profile.ts';
import { appendAllOf } from '../json-schema-downgrade/value-rules.ts';
import { stashKey, stashKeyword } from '../json-schema-downgrade/walk.ts';
import findSchemaPositions from '../json-schema-downgrade/schema-positions-openapi-2.ts';

const namespace = createNamespace(openApi2Namespace);

/**
 * OpenAPI 2.0 has no `nullable`; `x-nullable` is the extension 2.0 tools read instead.
 */
const NULLABLE = 'x-nullable';

/**
 * Annotations and OpenAPI 2.0 fields of the Schema Object. They stay on a schema when its
 * validation keywords are moved elsewhere.
 */
const ANNOTATION_KEYWORDS = [
  'title',
  'description',
  'default',
  'example',
  'examples',
  'readOnly',
  'discriminator',
  'xml',
  'externalDocs',
];

/**
 * The fields of an OpenAPI 2.0 Schema Object (and `$ref`), as in the official OpenAPI 2.0 schema;
 * any other field that is not an extension makes the Schema Object invalid.
 */
const SCHEMA_FIELDS = [
  '$ref',
  'format',
  'title',
  'description',
  'default',
  'multipleOf',
  'maximum',
  'exclusiveMaximum',
  'minimum',
  'exclusiveMinimum',
  'maxLength',
  'minLength',
  'pattern',
  'maxItems',
  'minItems',
  'uniqueItems',
  'maxProperties',
  'minProperties',
  'required',
  'enum',
  'additionalProperties',
  'type',
  'items',
  'allOf',
  'properties',
  'discriminator',
  'readOnly',
  'xml',
  'externalDocs',
  'example',
];

/**
 * The OpenAPI 2.0 target of the JSON Schema downgrade.
 */
const openAPI2Profile = defineProfile({
  name: 'OpenAPI 2.0',
  schemaFields: new Set(SCHEMA_FIELDS),
  annotationKeywords: new Set(ANNOTATION_KEYWORDS),
  nullableKeyword: NULLABLE,
  droppedKeywords: ['writeOnly', 'deprecated'],
  hasApplicators: false,
  keepRefSiblingsWithDiscriminator: true,
  // without `not`: no value is both a string and a number
  rejectAll: (schema) =>
    appendAllOf(
      schema,
      new ObjectElement({ type: 'string' }),
      new ObjectElement({ type: 'number' }),
    ),
  setNullOnly: (schema) => {
    schema.remove('type');
    schema.set('enum', new ArrayElement([new NullElement()]));
    schema.set(NULLABLE, true);
  },
  setNullable: (schema, warnings) => {
    schema.set(NULLABLE, true);
    warnings.add(
      schema.get(NULLABLE),
      'nullable-extension',
      `OpenAPI 2.0 has no "null" type; null is allowed through "${NULLABLE}", which JSON Schema validators ignore`,
    );
  },
  // a single `type` can't list several types, and without `anyOf` they can't be split
  splitTypes: (schema, types, nullable, warnings) => {
    stashKeyword(schema, 'type');
    warnings.add(
      schema.get(stashKey('type')),
      'moved-keyword',
      `"type" lists several types, which OpenAPI 2.0 does not support, and was moved to "${stashKey('type')}"`,
    );
    if (nullable) schema.set(NULLABLE, true);
    return [];
  },
  toSchemaElement: (element) => SchemaElement.refract(element),
  toSchemaReferenceElement: (element) => JSONReferenceElement.refract(element),
  isSchemaElement,
  isReferenceElement: (element: unknown): element is ObjectElement =>
    isReferenceElement(element) || isJSONReferenceElement(element),
  isPathItemElement,
  refract: (elementType: string, element: Element) =>
    namespace.getElementClass(elementType).refract(element),
  findSchemaPositions,
});

export default openAPI2Profile;
