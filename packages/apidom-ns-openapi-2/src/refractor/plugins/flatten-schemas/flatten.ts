import {
  Element,
  ObjectElement,
  MemberElement,
  isArrayElement,
  isMemberElement,
  isObjectElement,
  isStringElement,
  toValue,
} from '@swagger-api/apidom-core';
import {
  JSONReferenceElement,
  isJSONReferenceElement,
} from '@swagger-api/apidom-ns-json-schema-draft-4';

import DefinitionsElement from '../../../elements/Definitions.ts';
import { isPathItemElement, isReferenceElement } from '../../../predicates.ts';
import { createSchemaRegistry, signature, trackReferences, toFragment } from './pointers.ts';

/**
 * Options of the flatten transformation.
 * @public
 */
export interface FlattenSchemasOptions {
  /**
   * Extract every inline schema on its own, also when an identical schema was already extracted.
   * By default identical schemas share one definition.
   */
  readonly skipMatches?: boolean;
}

/**
 * HTTP methods of a Path Item, in the order of swagger-models' `Path.getOperations()`.
 */
const operationFields = ['get', 'put', 'head', 'post', 'delete', 'patch', 'options'];

type Schema = ObjectElement;

const get = (element: Element | undefined, key: string): Element | undefined =>
  isObjectElement(element) ? element.get(key) : undefined;

const getObject = (element: Element | undefined, key: string): ObjectElement | undefined => {
  const value = get(element, key);
  return isObjectElement(value) ? value : undefined;
};

const getString = (element: Element | undefined, key: string): string | undefined => {
  const value = get(element, key);
  return isStringElement(value) ? (toValue(value) as string) : undefined;
};

const entries = (element: ObjectElement | undefined): [string, Element | undefined][] =>
  element === undefined
    ? []
    : element.content.filter(isMemberElement).map((member) => {
        const { key, value } = member as MemberElement;
        return [String(toValue(key)), value as Element | undefined];
      });

const isSchemaObject = (element: Element | undefined): element is Schema =>
  isObjectElement(element) && !element.hasKey('$ref');

const type = (schema: Schema) => getString(schema, 'type');

const hasProperties = (schema: Schema) => {
  const properties = getObject(schema, 'properties');
  return properties !== undefined && properties.length > 0;
};

const isComposed = (schema: Schema) => isArrayElement(get(schema, 'allOf'));

const isArray = (schema: Schema) => type(schema) === 'array';

const additionalProperties = (schema: Schema): Schema | undefined => {
  const value = get(schema, 'additionalProperties');
  return isSchemaObject(value) ? value : undefined;
};

/**
 * The swagger-models (1.x) property classes, decided in the order of its `PropertyDeserializer`.
 */
const isComposedProperty = (schema: Schema) => isComposed(schema);
const isArrayProperty = (schema: Schema) => !isComposed(schema) && isArray(schema);
const isMapProperty = (schema: Schema) =>
  !isComposed(schema) &&
  (type(schema) === undefined || type(schema) === 'object') &&
  additionalProperties(schema) !== undefined;
const isObjectProperty = (schema: Schema) =>
  !isComposed(schema) &&
  !isMapProperty(schema) &&
  (type(schema) === 'object' || (type(schema) === undefined && hasProperties(schema)));

/** An object property with properties, the only kind swagger-parser extracts */
const isObjectWithProperties = (schema: Element | undefined): schema is Schema =>
  isSchemaObject(schema) && isObjectProperty(schema) && hasProperties(schema);

const items = (schema: Schema): Schema | undefined => {
  const value = get(schema, 'items');
  return isSchemaObject(value) ? value : undefined;
};

/**
 * Moves inline schemas of an OpenAPI 2.0 document to `definitions` and replaces them with
 * references, following swagger-parser (1.x) `InlineModelResolver` (`flatten`).
 *
 * The document is changed in place.
 */
const flattenSchemas = (
  swaggerElement: ObjectElement,
  { skipMatches = false }: FlattenSchemasOptions = {},
): void => {
  const generated = new Map<string, string>();
  const tracker = trackReferences(
    swaggerElement,
    (element) =>
      isReferenceElement(element) ||
      isJSONReferenceElement(element) ||
      (isPathItemElement(element) && (element as ObjectElement).hasKey('$ref')),
    () => false, // OpenAPI 2.0 discriminators hold a property name, not references
  );
  let definitions = getObject(swaggerElement, 'definitions');

  const extracted = createSchemaRegistry<string>();

  const uniqueName = (key: string) => {
    const base = key.replace(/[^a-z_.A-Z0-9 ]/g, '');
    let count = 0;
    for (;;) {
      const name = count > 0 ? `${base}_${count}` : base;
      if (definitions === undefined || !definitions.hasKey(name)) return name;
      count += 1;
    }
  };

  /** Adds an extracted schema to `definitions` and returns the name it is stored under. */
  const store = (name: string, schema: Schema): string => {
    const known = extracted.get(schema);
    if (known !== undefined) return known;
    // the name was chosen before the schema's own properties were flattened, which may have taken it
    const unique = definitions?.hasKey(name) ? uniqueName(name) : name;
    generated.set(signature(schema), unique);
    if (definitions === undefined) {
      definitions = new DefinitionsElement();
      swaggerElement.set('definitions', definitions);
    }
    definitions.set(unique, schema);
    extracted.set(schema, unique);
    return unique;
  };

  const makeRef = (name: string) => {
    const reference = new JSONReferenceElement({ $ref: toFragment(['definitions', name]) });
    reference.setMetaProperty('referenced-element', 'schema');
    return reference;
  };

  /** swagger-parser's `makeRefProperty`: the reference keeps the schema's extensions. */
  const makeRefProperty = (name: string, schema: Schema) => {
    const reference = makeRef(name);
    entries(schema).forEach(([key, value]) => {
      if (key.startsWith('x-') && value !== undefined) reference.set(key, value.clone());
    });
    return reference;
  };

  const resolveModelName = (schema: Schema, key: string) =>
    uniqueName(getString(schema, 'title') ?? key);

  /**
   * Extracts `schema` (unless an identical schema was extracted before) and returns the reference
   * that replaces it.
   */
  const extract = (schema: Schema, name: string, extensions = false): ObjectElement => {
    const known = extracted.get(schema);
    if (known !== undefined) {
      return extensions ? makeRefProperty(known, schema) : makeRef(known);
    }
    const existing = skipMatches ? undefined : generated.get(signature(schema));
    if (existing !== undefined) {
      tracker.replaced(schema, ['definitions', existing]);
      return extensions ? makeRefProperty(existing, schema) : makeRef(existing);
    }
    const stored = store(name, schema);
    return extensions ? makeRefProperty(stored, schema) : makeRef(stored);
  };

  const visiting = new Set<ObjectElement>();

  // assigned below; modelFromProperty and it recurse into each other
  let flattenProperties: (properties: ObjectElement | undefined, path: string) => void;

  /** swagger-parser's `modelFromProperty(ObjectProperty)`, except that the schema is kept as it is. */
  const modelFromProperty = (schema: Schema, path: string): Schema => {
    flattenProperties(getObject(schema, 'properties'), path);
    return schema;
  };

  flattenProperties = (properties, path) => {
    if (properties === undefined || visiting.has(properties)) return;
    visiting.add(properties);
    const updates: [string, ObjectElement][] = [];

    entries(properties).forEach(([key, property]) => {
      if (!isSchemaObject(property)) return;

      if (isObjectProperty(property) && hasProperties(property)) {
        const name = resolveModelName(property, `${path}_${key}`);
        updates.push([key, extract(modelFromProperty(property, name), name)]);
      } else if (isArrayProperty(property)) {
        const inner = items(property);
        if (!isObjectWithProperties(inner)) return;
        flattenProperties(getObject(inner, 'properties'), path);
        const name = resolveModelName(inner, `${path}_${key}`);
        property.set('items', extract(modelFromProperty(inner, name), name));
      } else if (isMapProperty(property)) {
        const inner = additionalProperties(property);
        if (!isObjectWithProperties(inner)) return;
        flattenProperties(getObject(inner, 'properties'), path);
        const name = resolveModelName(inner, `${path}_${key}`);
        property.set('additionalProperties', extract(modelFromProperty(inner, name), name));
      } else if (isComposedProperty(property)) {
        const name = resolveModelName(property, `${path}_${key}`);
        // the members stay inline; swagger-parser leaves their properties for a second run, which
        // would make the plugin not idempotent
        const allOf = get(property, 'allOf');
        if (isArrayElement(allOf)) {
          allOf.content.forEach((member) => {
            if (isSchemaObject(member as Element)) {
              flattenProperties(getObject(member as Element, 'properties'), name);
            }
          });
        }
        updates.push([key, extract(property, name)]);
      }
    });

    updates.forEach(([key, reference]) => properties.set(key, reference));
    visiting.delete(properties);
  };

  const flattenBodyParameter = (pathname: string, parameter: ObjectElement) => {
    const model = get(parameter, 'schema');
    if (!isSchemaObject(model)) return;
    const parameterName = getString(parameter, 'name') ?? '';

    if (isArray(model)) {
      const inner = items(model);
      if (!isObjectWithProperties(inner)) return;
      flattenProperties(getObject(inner, 'properties'), pathname);
      const name = resolveModelName(inner, parameterName);
      model.set('items', extract(modelFromProperty(inner, name), name));
    } else if (!isComposed(model)) {
      if ((type(model) === undefined || type(model) === 'object') && hasProperties(model)) {
        flattenProperties(getObject(model, 'properties'), pathname);
        const name = resolveModelName(model, parameterName);
        parameter.set('schema', makeRef(store(name, model)));
      }
    }
  };

  const flattenResponses = (pathname: string, responses: Element | undefined) => {
    entries(isObjectElement(responses) ? responses : undefined).forEach(([key, response]) => {
      if (key.startsWith('x-') || !isSchemaObject(response)) return;
      const property = get(response, 'schema');
      if (!isSchemaObject(property)) return;

      if (isObjectProperty(property) && hasProperties(property)) {
        const name = resolveModelName(property, `inline_response_${key}`);
        response.set('schema', extract(modelFromProperty(property, name), name, true));
      } else if (isArrayProperty(property)) {
        const inner = items(property);
        if (!isObjectWithProperties(inner)) return;
        flattenProperties(getObject(inner, 'properties'), pathname);
        const name = resolveModelName(inner, `inline_response_${key}`);
        property.set('items', extract(modelFromProperty(inner, name), name, true));
      } else if (isMapProperty(property)) {
        const inner = additionalProperties(property);
        if (!isObjectWithProperties(inner)) return;
        flattenProperties(getObject(inner, 'properties'), pathname);
        const name = resolveModelName(inner, `inline_response_${key}`);
        property.set('additionalProperties', extract(modelFromProperty(inner, name), name));
      }
    });
  };

  const flattenPaths = () => {
    entries(getObject(swaggerElement, 'paths')).forEach(([pathname, pathItem]) => {
      if (pathname.startsWith('x-')) return;
      operationFields
        .map((field) => get(pathItem, field))
        .filter(isObjectElement)
        .forEach((operation) => {
          const parameters = get(operation, 'parameters');
          if (isArrayElement(parameters)) {
            parameters.content.forEach((parameter) => {
              if (
                isSchemaObject(parameter as Element) &&
                getString(parameter as Element, 'in') === 'body'
              ) {
                flattenBodyParameter(pathname, parameter as ObjectElement);
              }
            });
          }
          flattenResponses(pathname, get(operation, 'responses'));
        });
    });
  };

  const flattenDefinitions = () => {
    entries(definitions).forEach(([modelName, model]) => {
      if (!isSchemaObject(model)) return;

      if (isComposed(model)) {
        const allOf = get(model, 'allOf');
        if (!isArrayElement(allOf)) return;
        allOf.content.forEach((member) => {
          if (isSchemaObject(member as Element)) {
            flattenProperties(getObject(member as Element, 'properties'), modelName);
          }
        });
      } else if (isArray(model)) {
        const inner = items(model);
        if (!isObjectWithProperties(inner)) return;
        // swagger-parser leaves the properties of the items inline until a second run
        flattenProperties(
          getObject(inner, 'properties'),
          resolveModelName(inner, `${modelName}_inner`),
        );
        const name = resolveModelName(inner, `${modelName}_inner`);
        model.set('items', extract(modelFromProperty(inner, name), name));
      } else {
        flattenProperties(getObject(model, 'properties'), modelName);
      }
    });
  };

  flattenPaths();
  flattenDefinitions();
  tracker.rewrite();
};

export default flattenSchemas;
