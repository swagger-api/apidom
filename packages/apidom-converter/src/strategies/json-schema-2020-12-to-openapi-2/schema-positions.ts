import {
  Element,
  isArrayElement,
  isBooleanElement,
  isObjectElement,
  toValue,
} from '@swagger-api/apidom-core';
import {
  isDefinitionsElement,
  isJSONReferenceElement,
  isParameterElement,
  isReferenceElement,
  isResponseElement,
  isSchemaElement,
} from '@swagger-api/apidom-ns-openapi-2';

/**
 * A schema, or a reference in a schema position: a JSON Reference (`$ref` in a Schema Object), or
 * a Reference Object refracted as a schema reference.
 */
const isSchemaPosition = (element: Element): boolean =>
  isSchemaElement(element) ||
  isJSONReferenceElement(element) ||
  (isReferenceElement(element) && toValue(element.meta.get('referenced-element')) === 'schema');

/**
 * A boolean schema is not refracted as a Schema Object, so it is found by the field it is in.
 */
const isBooleanSchemaPosition = (element: Element, parent: Element, key: string): boolean =>
  isBooleanElement(element) &&
  (isDefinitionsElement(parent) ||
    (key === 'schema' && (isParameterElement(parent) || isResponseElement(parent))));

/**
 * JSON Pointer tokens of every outermost schema in an OpenAPI 2.0 element tree
 * (`definitions.X`, a body Parameter's or a Response's `schema`, …).
 */
const findSchemaPositions = (element: Element): string[][] => {
  const positions: string[][] = [];

  const walk = (current: Element, tokens: string[]): void => {
    if (tokens.length > 0 && isSchemaPosition(current)) {
      positions.push(tokens);
      return;
    }
    if (isObjectElement(current)) {
      current.forEach((value: Element, key: Element) => {
        const name = String(toValue(key));
        if (isBooleanSchemaPosition(value, current, name)) {
          positions.push([...tokens, name]);
        } else {
          walk(value, [...tokens, name]);
        }
      });
    } else if (isArrayElement(current)) {
      (current.content as Element[]).forEach((item, index) =>
        walk(item, [...tokens, String(index)]),
      );
    }
  };

  walk(element, []);

  return positions;
};

export default findSchemaPositions;
