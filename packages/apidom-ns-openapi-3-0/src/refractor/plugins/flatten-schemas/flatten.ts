import {
  Element,
  ObjectElement,
  ArrayElement,
  isArrayElement,
  isMemberElement,
  isObjectElement,
  isStringElement,
  toValue,
} from '@swagger-api/apidom-core';

import { createSchemaRegistry, signature, trackReferences, toFragment } from './pointers.ts';

/**
 * Options of the flatten transformation.
 * @public
 */
export interface FlattenSchemasOptions {
  /**
   * Extract every inline schema on its own, also when an identical schema was already extracted.
   * By default identical schemas share one component.
   */
  readonly skipMatches?: boolean;
  /**
   * Also extract inline `allOf` / `anyOf` / `oneOf` members.
   */
  readonly flattenComposedSchemas?: boolean;
}

/**
 * What differs between the OpenAPI 3.x versions.
 * @public
 */
export interface FlattenSchemasAdapter {
  /** Creates a schema that references `#/components/schemas/<name>`. */
  createSchemaReference($ref: string): ObjectElement;
  createComponents(): ObjectElement;
  createComponentsSchemas(): ObjectElement;
  /** The operations of a Path Item, in the order swagger-parser reads them. */
  operations(pathItem: ObjectElement): ObjectElement[];
  /** Whether an element is a reference whose `$ref` is followed (Reference, Path Item, Schema). */
  isReference(element: Element): boolean;
  isDiscriminator(element: Element): boolean;
}

/**
 * HTTP methods of a Path Item, in the order of swagger-core's `PathItem.readOperations()`.
 * @public
 */
export const operationFields = [
  'get',
  'put',
  'post',
  'delete',
  'options',
  'head',
  'patch',
  'trace',
];

const COMPONENTS_SCHEMAS = ['components', 'schemas'];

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
        return [String(toValue(member.key)), member.value as Element | undefined];
      });

const isSchemaObject = (element: Element | undefined): element is Schema =>
  isObjectElement(element) && !element.hasKey('$ref');

const typeIncludes = (schema: Schema, type: string): boolean => {
  const value = get(schema, 'type');
  if (isStringElement(value)) return (toValue(value) as string).toLowerCase() === type;
  if (isArrayElement(value)) return (toValue(value) as unknown[]).includes(type);
  return false;
};

const hasType = (schema: Schema) => schema.hasKey('type');

/** `getProperties() != null` */
const hasPropertiesField = (schema: Schema) => isObjectElement(get(schema, 'properties'));

/** `getProperties() != null && getProperties().size() > 0` */
const hasProperties = (schema: Schema) => {
  const properties = getObject(schema, 'properties');
  return properties !== undefined && properties.length > 0;
};

const compositionKeywords = ['allOf', 'anyOf', 'oneOf'];

/** swagger-core's `ComposedSchema` */
const isComposed = (schema: Schema) =>
  compositionKeywords.some((keyword) => isArrayElement(get(schema, keyword)));

/** swagger-core's `ArraySchema` */
const isArray = (schema: Schema) => typeIncludes(schema, 'array');

const isObjectSchema = (schema: Element | undefined): schema is Schema =>
  isSchemaObject(schema) &&
  (typeIncludes(schema, 'object') ||
    (!hasType(schema) && hasProperties(schema)) ||
    isComposed(schema));

const items = (schema: Schema): Schema | undefined => {
  const value = get(schema, 'items');
  return isSchemaObject(value) ? value : undefined;
};

/** `additionalProperties` that is a schema, not a boolean */
const additionalProperties = (schema: Schema): Schema | undefined => {
  const value = get(schema, 'additionalProperties');
  return isSchemaObject(value) ? value : undefined;
};

/**
 * Java's `String.split("/")`: trailing empty strings are dropped.
 */
const splitPath = (pathname: string) => {
  const parts = pathname.split('/');
  while (parts.length > 0 && parts[parts.length - 1] === '') parts.pop();
  return parts;
};

const pathBody = (pathname: string) => {
  const normalize = (part: string) => part.replace(/\./g, '_');
  const parts = splitPath(pathname);
  let body = '';
  if (parts.length > 2) body += `${normalize(parts[parts.length - 2])}_`;
  if (parts.length > 1) body += `${normalize(parts[parts.length - 1])}_`;
  return `${body}body`;
};

/**
 * Moves inline schemas of an OpenAPI 3.x document to `components/schemas` and replaces them with
 * references, following swagger-parser's `InlineModelResolver` (`ParseOptions.setFlatten(true)`).
 *
 * The document is changed in place.
 * @public
 */
const flattenSchemas = (
  openApiElement: ObjectElement,
  adapter: FlattenSchemasAdapter,
  { skipMatches = false, flattenComposedSchemas = false }: FlattenSchemasOptions = {},
): void => {
  const generated = new Map<string, string>();
  const tracker = trackReferences(openApiElement, adapter.isReference, adapter.isDiscriminator);
  let schemas: ObjectElement | undefined = getObject(
    getObject(openApiElement, 'components'),
    'schemas',
  );

  const ensureSchemas = (): ObjectElement => {
    if (schemas !== undefined) return schemas;
    let components = getObject(openApiElement, 'components');
    if (components === undefined) {
      components = adapter.createComponents();
      openApiElement.set('components', components);
    }
    schemas = adapter.createComponentsSchemas();
    components.set('schemas', schemas);
    return schemas;
  };

  const refTo = (name: string) => toFragment([...COMPONENTS_SCHEMAS, name]);

  const makeRef = (name: string) => adapter.createSchemaReference(refTo(name));

  /** swagger-parser's `makeRefProperty`: the reference keeps the schema's extensions. */
  const makeRefProperty = (name: string, schema: Schema) => {
    const reference = makeRef(name);
    entries(schema).forEach(([key, value]) => {
      if (key.startsWith('x-') && value !== undefined) reference.set(key, value.clone());
    });
    return reference;
  };

  const uniqueName = (key: string) => {
    const base = key.replace(/[^a-z_.A-Z0-9 ]/g, '');
    let count = 0;
    for (;;) {
      const name = count > 0 ? `${base}_${count}` : base;
      if (schemas === undefined || !schemas.hasKey(name)) return name;
      count += 1;
    }
  };

  const resolveModelName = (schema: Schema, key: string) =>
    uniqueName(getString(schema, 'title') ?? key);

  const matchGenerated = (schema: Schema): string | undefined =>
    skipMatches ? undefined : generated.get(signature(schema));

  const extracted = createSchemaRegistry<string>();

  /** Adds an extracted schema to `components/schemas` and returns the name it is stored under. */
  const store = (name: string, schema: Schema): string => {
    const known = extracted.get(schema);
    if (known !== undefined) return known;
    // the name was chosen before the schema's own properties were flattened, which may have taken it
    const unique = schemas?.hasKey(name) ? uniqueName(name) : name;
    generated.set(signature(schema), unique);
    tracker.stored(schema);
    ensureSchemas().set(unique, schema);
    extracted.set(schema, unique);
    return unique;
  };

  /** The inline schema is dropped in favour of an identical, already extracted one. */
  const replacedBy = (schema: Schema, name: string) => {
    const retained = getObject(schemas, name);
    if (retained !== undefined) tracker.replaced(schema, retained);
  };

  const visiting = new Set<Schema>();

  // assigned below; createModelFromProperty, flattenComposedSchema and it recurse into each other
  let flattenProperties: (properties: ObjectElement, path: string) => void;

  /** swagger-parser's `createModelFromProperty`, except that the schema is kept as it is. */
  const createModelFromProperty = (schema: Schema, path: string): Schema => {
    if (!(isComposed(schema) && flattenComposedSchemas)) {
      const properties = getObject(schema, 'properties');
      if (properties !== undefined) flattenProperties(properties, path);
    }
    return schema;
  };

  /**
   * Extracts `schema` (unless an identical schema was extracted before) and returns the reference
   * that replaces it.
   */
  const extract = (
    schema: Schema,
    name: string,
    { match, extensions }: { match: boolean; extensions: boolean },
  ): ObjectElement => {
    const known = extracted.get(schema);
    if (known !== undefined) {
      return extensions ? makeRefProperty(known, schema) : makeRef(known);
    }
    const existing = match ? matchGenerated(schema) : undefined;
    if (existing !== undefined) {
      replacedBy(schema, existing);
      return extensions ? makeRefProperty(existing, schema) : makeRef(existing);
    }
    const stored = store(name, schema);
    return extensions ? makeRefProperty(stored, schema) : makeRef(stored);
  };

  const flattenComposedSchema = (schema: Schema, key: string) => {
    const keyword = compositionKeywords.find((k) => get(schema, k) !== undefined);
    const list = keyword === undefined ? undefined : get(schema, keyword);
    if (!isArrayElement(list)) return;
    // swagger-parser reuses this variable for the resolved names, so names chain up
    let inlineModelName = { allOf: 'AllOf', anyOf: 'AnyOf', oneOf: 'OneOf' }[keyword!];

    (list as ArrayElement).content.forEach((member, i) => {
      if (!isSchemaObject(member as Element)) return;
      const inline = member as Schema;
      const properties = getObject(inline, 'properties');
      if (properties !== undefined) flattenProperties(properties, key);
      if (flattenComposedSchemas) {
        const name = resolveModelName(inline, `${key}${inlineModelName}_${i + 1}`);
        inlineModelName = name;
        (list as ArrayElement).content[i] = makeRef(store(name, inline));
      }
    });
  };

  flattenProperties = (properties: ObjectElement, path: string) => {
    if (visiting.has(properties)) return;
    visiting.add(properties);

    const updates: [string, ObjectElement][] = [];

    entries(properties).forEach(([key, property]) => {
      if (!isSchemaObject(property)) return;

      if (isObjectSchema(property) && hasProperties(property)) {
        const name = resolveModelName(property, `${path}_${key}`);
        const model = createModelFromProperty(property, name);
        updates.push([key, extract(model, name, { match: true, extensions: false })]);
      } else if (isArray(property)) {
        const inner = items(property);
        if (!isObjectSchema(inner)) return;
        if (hasProperties(inner)) {
          flattenProperties(getObject(inner, 'properties')!, path);
          const name = resolveModelName(inner, `${path}_${key}`);
          const model = createModelFromProperty(inner, name);
          property.set('items', extract(model, name, { match: true, extensions: false }));
        } else if (isComposed(inner) && flattenComposedSchemas) {
          flattenComposedSchema(inner, key);
          const name = resolveModelName(inner, `${path}_${key}`);
          const model = createModelFromProperty(inner, name);
          property.set('items', extract(model, name, { match: true, extensions: false }));
        }
      } else {
        const inner = additionalProperties(property);
        if (inner === undefined || !isObjectSchema(inner) || !hasProperties(inner)) return;
        flattenProperties(getObject(inner, 'properties')!, path);
        const name = resolveModelName(inner, `${path}_${key}`);
        const model = createModelFromProperty(inner, name);
        property.set(
          'additionalProperties',
          extract(model, name, { match: true, extensions: false }),
        );
      }
    });

    updates.forEach(([key, reference]) => properties.set(key, reference));
    visiting.delete(properties);
  };

  const flattenBody = (pathname: string, body: Element | undefined) => {
    if (!isSchemaObject(body)) return;
    entries(getObject(body, 'content')).forEach(([mediaTypeName, mediaType]) => {
      const model = get(mediaType, 'schema');
      if (!isSchemaObject(model)) return;
      const genericName = pathBody(pathname);

      if (hasProperties(model)) {
        flattenProperties(getObject(model, 'properties')!, pathname);
        const name = resolveModelName(model, genericName);
        (mediaType as ObjectElement).set('schema', makeRef(store(name, model)));
      } else if (isComposed(model)) {
        flattenComposedSchema(model, pathname);
        const name = resolveModelName(model, genericName);
        (mediaType as ObjectElement).set('schema', makeRefProperty(store(name, model), model));
      } else if (isArray(model)) {
        const inner = items(model);
        if (!isObjectSchema(inner)) return;
        if (hasProperties(inner)) {
          flattenProperties(getObject(inner, 'properties')!, pathname);
          const name = resolveModelName(inner, genericName);
          model.set('items', extract(inner, name, { match: true, extensions: false }));
        } else if (isComposed(inner) && flattenComposedSchemas) {
          flattenComposedSchema(inner, mediaTypeName);
          const name = resolveModelName(inner, `inline_body_items_${mediaTypeName}_${pathname}`);
          model.set('items', extract(inner, name, { match: false, extensions: true }));
        }
      }
    });
  };

  const flattenParams = (pathname: string, parameters: Element | undefined) => {
    if (!isArrayElement(parameters)) return;
    parameters.content.forEach((parameter) => {
      if (!isSchemaObject(parameter as Element)) return;
      const model = get(parameter as Element, 'schema');
      if (!isSchemaObject(model)) return;
      const parameterName = getString(parameter as Element, 'name') ?? '';

      if (hasPropertiesField(model)) {
        if ((!hasType(model) || typeIncludes(model, 'object')) && hasProperties(model)) {
          flattenProperties(getObject(model, 'properties')!, pathname);
          const name = resolveModelName(model, parameterName);
          (parameter as ObjectElement).set('schema', makeRef(store(name, model)));
        }
      } else if (isComposed(model)) {
        const name = resolveModelName(model, parameterName);
        (parameter as ObjectElement).set('schema', makeRef(store(name, model)));
      } else if (isArray(model)) {
        const inner = items(model);
        if (!isObjectSchema(inner)) return;
        if (hasProperties(inner)) {
          flattenProperties(getObject(inner, 'properties')!, pathname);
          const name = resolveModelName(inner, parameterName);
          // swagger-parser registers the array itself here, which references itself
          model.set('items', extract(inner, name, { match: true, extensions: false }));
        } else if (isComposed(inner) && flattenComposedSchemas) {
          flattenComposedSchema(inner, parameterName);
          const name = resolveModelName(inner, `inline_parameter_items_${parameterName}`);
          model.set('items', extract(inner, name, { match: false, extensions: true }));
        }
      }
    });
  };

  const flattenArraySchema = (inner: Schema, key: string, pathname: string, array: Schema) => {
    if (hasProperties(inner)) {
      flattenProperties(getObject(inner, 'properties')!, pathname);
      const name = resolveModelName(inner, `inline_response_${key}`);
      array.set('items', extract(inner, name, { match: true, extensions: true }));
    } else if (isComposed(inner) && flattenComposedSchemas) {
      flattenComposedSchema(inner, key);
      const name = resolveModelName(inner, `inline_response_items${key}`);
      array.set('items', extract(inner, name, { match: false, extensions: true }));
    }
  };

  /** Replaces `holder[field]`, the `additionalProperties` of a map or the `items` of an array. */
  const flattenMapSchema = (
    inner: Schema,
    key: string,
    pathname: string,
    holder: Schema,
    field = 'additionalProperties',
  ) => {
    if (hasProperties(inner)) {
      flattenProperties(getObject(inner, 'properties')!, pathname);
      const name = resolveModelName(inner, key);
      holder.set(field, extract(inner, name, { match: true, extensions: false }));
    } else if (isComposed(inner) && flattenComposedSchemas) {
      flattenComposedSchema(inner, key);
      const name = resolveModelName(inner, key);
      holder.set(field, extract(inner, name, { match: false, extensions: false }));
    }
  };

  const flattenResponses = (pathname: string, responses: Element | undefined) => {
    if (!isObjectElement(responses)) return;
    entries(responses).forEach(([responseCode, response]) => {
      if (responseCode.startsWith('x-') || !isSchemaObject(response)) return;
      // swagger-parser prefixes the key of a response once one of its media types is a map,
      // which also names the media types after it
      let key = responseCode;
      entries(getObject(response, 'content')).forEach(([, media]) => {
        const mediaSchema = get(media, 'schema');
        if (!isSchemaObject(mediaSchema)) return;

        if (isObjectSchema(mediaSchema)) {
          if (hasProperties(mediaSchema) || isComposed(mediaSchema)) {
            const name = resolveModelName(mediaSchema, `inline_response_${key}`);
            (media as ObjectElement).set(
              'schema',
              extract(mediaSchema, name, { match: true, extensions: true }),
            );
          } else {
            const inner = additionalProperties(mediaSchema);
            if (inner === undefined) return;
            if (isObjectSchema(inner)) {
              key = `inline_response_map${key}`;
              flattenMapSchema(inner, key, pathname, mediaSchema);
            } else if (isArray(inner)) {
              const innerItems = items(inner);
              if (isObjectSchema(innerItems)) {
                key = `inline_response_map_items${key}`;
                flattenMapSchema(innerItems, key, pathname, inner, 'items');
              }
            }
          }
        } else if (isArray(mediaSchema)) {
          const inner = items(mediaSchema);
          if (isObjectSchema(inner)) flattenArraySchema(inner, key, pathname, mediaSchema);
        } else {
          const inner = additionalProperties(mediaSchema);
          if (inner !== undefined && isObjectSchema(inner)) {
            key = `inline_response_map${key}`;
            flattenMapSchema(inner, key, pathname, mediaSchema);
          }
        }
      });
    });
  };

  const flattenPaths = () => {
    entries(getObject(openApiElement, 'paths')).forEach(([pathname, pathItem]) => {
      if (pathname.startsWith('x-') || !isObjectElement(pathItem)) return;
      adapter.operations(pathItem).forEach((operation) => {
        flattenBody(pathname, get(operation, 'requestBody'));
        flattenParams(pathname, get(operation, 'parameters'));
        flattenResponses(pathname, get(operation, 'responses'));
      });
    });
  };

  const flattenDefinitions = () => {
    const processed = new Set<string>();

    const flattenDefinition = ([modelName, model]: [string, Element | undefined]) => {
      processed.add(modelName);
      if (!isSchemaObject(model)) return;

      if (hasPropertiesField(model)) {
        flattenProperties(getObject(model, 'properties')!, modelName);
      } else if (isArray(model)) {
        const inner = items(model);
        if (!isObjectSchema(inner)) return;
        if (hasProperties(inner)) {
          // swagger-parser leaves the properties of the items inline until a second run
          flattenProperties(
            getObject(inner, 'properties')!,
            resolveModelName(inner, `${modelName}_inner`),
          );
          const name = resolveModelName(inner, `${modelName}_inner`);
          model.set('items', extract(inner, name, { match: true, extensions: false }));
        } else if (isComposed(inner) && flattenComposedSchemas) {
          flattenComposedSchema(inner, modelName);
          const name = resolveModelName(inner, `inline_array_items_${modelName}`);
          model.set('items', extract(inner, name, { match: false, extensions: true }));
        }
      } else if (isComposed(model)) {
        flattenComposedSchema(model, modelName);
      }
    };

    // swagger-parser leaves what the definitions extract on the way for a second run, which would
    // make the plugin not idempotent; every definition is flattened, once, in this run
    for (;;) {
      const pending = entries(schemas).filter(([modelName]) => !processed.has(modelName));
      if (pending.length === 0) return;
      pending.forEach(flattenDefinition);
    }
  };

  flattenPaths();
  flattenDefinitions();
  tracker.rewrite();
};

export default flattenSchemas;
