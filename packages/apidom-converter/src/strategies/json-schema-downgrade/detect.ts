import {
  Element,
  ObjectElement,
  isArrayElement,
  isBooleanElement,
  isNumberElement,
  isObjectElement,
  isStringElement,
  toValue,
} from '@swagger-api/apidom-core';

import { isExtensionKeyword } from './keywords.ts';
import { decodeFragment } from './refs.ts';
import { subschemaPositions } from './walk.ts';
import type { TargetProfile } from './profile.ts';

/**
 * A `$ref` that is not a plain JSON Pointer reference: an `$anchor` (`#name`) or a bare URI
 * that may name an `$id`.
 */
export const isNonPointerRef = (ref: string): boolean => {
  const hashIndex = ref.indexOf('#');
  if (hashIndex === -1) return false;
  const fragment = ref.slice(hashIndex + 1);
  return fragment !== '' && !decodeFragment(fragment).startsWith('/');
};

const isOwnConstructInvalid = (schema: ObjectElement, profile: TargetProfile): boolean => {
  const keys = schema.keys().map(String);

  if (keys.some((key) => profile.triggerKeywords.has(key))) return true;

  const type = schema.get('type');
  if (isArrayElement(type)) return true;
  if (isStringElement(type) && toValue(type) === 'null') return true;

  const exclusiveMinimum = schema.get('exclusiveMinimum');
  const exclusiveMaximum = schema.get('exclusiveMaximum');
  if (isNumberElement(exclusiveMinimum) || isNumberElement(exclusiveMaximum)) return true;

  if (isArrayElement(schema.get('items'))) return true;
  // OpenAPI 3.0 requires `items` for arrays, and ApiDOM's OpenAPI 2.0 lint reports a missing one
  if (isStringElement(type) && toValue(type) === 'array' && !schema.hasKey('items')) return true;

  const required = schema.get('required');
  if (isArrayElement(required) && required.length === 0) return true;

  const enumElement = schema.get('enum');
  if (isArrayElement(enumElement) && enumElement.length === 0) return true;

  const ref = schema.get('$ref');
  if (isStringElement(ref)) {
    if (isNonPointerRef(toValue(ref))) return true;
    // validation keywords next to $ref apply in JSON Schema; OpenAPI 3.0 and 2.0 ignore them
    if (
      keys.some(
        (key) => key !== '$ref' && !profile.annotationKeywords.has(key) && !isExtensionKeyword(key),
      )
    ) {
      return true;
    }
  }

  return subschemaPositions(schema).some(
    (position) => isBooleanElement(position.element) && position.keyword !== 'additionalProperties',
  );
};

/**
 * Whether a schema, or any of its subschemas, contains a construct that is invalid in the
 * target's Schema Object and that the downgrade rules handle. Only schema positions are
 * inspected; data such as `example`, `default`, `enum` or extensions is never treated as schema.
 */
const needsDowngrade = (schema: Element, profile: TargetProfile): boolean => {
  if (isBooleanElement(schema)) return true;
  if (!isObjectElement(schema)) return false;
  if (isOwnConstructInvalid(schema, profile)) return true;

  return subschemaPositions(schema).some(
    (position) => isObjectElement(position.element) && needsDowngrade(position.element, profile),
  );
};

export default needsDowngrade;
