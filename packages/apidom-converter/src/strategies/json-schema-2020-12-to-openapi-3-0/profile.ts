import {
  ArrayElement,
  Element,
  NullElement,
  ObjectElement,
  cloneDeep,
  createNamespace,
} from '@swagger-api/apidom-core';
import openApi3_0Namespace, {
  ReferenceElement,
  SchemaElement,
  isPathItemElement,
  isReferenceElement,
  isSchemaElement,
} from '@swagger-api/apidom-ns-openapi-3-0';

import { defineProfile } from '../json-schema-downgrade/profile.ts';
import { TYPE_SPECIFIC_KEYWORDS } from '../json-schema-downgrade/keywords.ts';
import { addKeyword } from '../json-schema-downgrade/value-rules.ts';
import findSchemaPositions from '../json-schema-downgrade/schema-positions-openapi-3-0.ts';
import { checkDiscriminator, rebaseOpenAPI30URIs, setOpenAPIVersion } from './post-pass.ts';

const namespace = createNamespace(openApi3_0Namespace);

/**
 * Keywords that are annotations or OpenAPI 3.0 extensions of the Schema Object.
 * They stay on a schema when its validation keywords are moved elsewhere.
 */
const ANNOTATION_KEYWORDS = [
  'title',
  'description',
  'default',
  'example',
  'examples',
  'deprecated',
  'readOnly',
  'writeOnly',
  'nullable',
  'discriminator',
  'xml',
  'externalDocs',
];

/**
 * The fields of an OpenAPI 3.0 Schema Object (and `$ref`); any other field that is not an
 * extension makes the Schema Object invalid.
 */
const SCHEMA_FIELDS = [
  '$ref',
  'title',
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
  'type',
  'not',
  'allOf',
  'oneOf',
  'anyOf',
  'items',
  'properties',
  'additionalProperties',
  'description',
  'format',
  'default',
  'nullable',
  'discriminator',
  'readOnly',
  'writeOnly',
  'example',
  'externalDocs',
  'deprecated',
  'xml',
];

/**
 * Splits several types into `anyOf` branches. Only the type-specific keywords go into the
 * branches; annotations, OpenAPI keywords and applicators stay on the schema.
 */
const splitTypes = (schema: ObjectElement, types: string[], nullable: boolean): ObjectElement[] => {
  const moved = new Set<string>();
  const branches = types.map((type) => {
    const branch = new ObjectElement({ type });
    (TYPE_SPECIFIC_KEYWORDS[type] ?? []).forEach((keyword) => {
      if (!schema.hasKey(keyword)) return;
      branch.set(keyword, cloneDeep(schema.get(keyword)));
      moved.add(keyword);
    });
    if (nullable) branch.set('nullable', true);
    return branch;
  });

  moved.forEach((keyword) => schema.remove(keyword));
  schema.remove('type');

  addKeyword(schema, 'anyOf', new ArrayElement(branches));

  return branches;
};

/**
 * The OpenAPI 3.0 target of the JSON Schema downgrade.
 */
const openAPI30Profile = defineProfile({
  name: 'OpenAPI 3.0',
  schemaFields: new Set(SCHEMA_FIELDS),
  annotationKeywords: new Set(ANNOTATION_KEYWORDS),
  nullableKeyword: 'nullable',
  droppedKeywords: [],
  hasApplicators: true,
  keepRefSiblingsWithDiscriminator: false,
  // keeps an existing `not`
  rejectAll: (schema) => addKeyword(schema, 'not', new ObjectElement({})),
  // Ajv rejects `nullable` without `type`, hence the `string` type
  setNullOnly: (schema) => {
    schema.set('type', 'string');
    schema.set('nullable', true);
    schema.set('enum', new ArrayElement([new NullElement()]));
  },
  setNullable: (schema) => {
    schema.set('nullable', true);
  },
  splitTypes,
  toSchemaElement: (element) => SchemaElement.refract(element),
  toSchemaReferenceElement: (element) => ReferenceElement.refract(element),
  isSchemaElement,
  isReferenceElement,
  isPathItemElement,
  refract: (elementType: string, element: Element) =>
    namespace.getElementClass(elementType).refract(element),
  findSchemaPositions,
  rebase: rebaseOpenAPI30URIs,
  checkDiscriminator,
  finish: setOpenAPIVersion,
});

export default openAPI30Profile;
