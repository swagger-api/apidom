import {
  ArrayElement,
  cloneDeep,
  Element,
  MemberElement,
  ObjectElement,
  isObjectElement,
} from '@swagger-api/apidom-core';
import {
  ComponentsSchemasElement,
  flattenSchemas,
  flattenSchemasOperationFields,
  isDiscriminatorElement,
} from '@swagger-api/apidom-ns-openapi-3-0';
import type {
  FlattenSchemasAdapter,
  FlattenSchemasOptions,
} from '@swagger-api/apidom-ns-openapi-3-0';

import OpenApi3_2Element from '../../elements/OpenApi3-2.ts';
import ComponentsElement from '../../elements/Components.ts';
import SchemaElement from '../../elements/Schema.ts';
import {
  isOperationElement,
  isPathItemElement,
  isReferenceElement,
  isSchemaElement,
} from '../../predicates.ts';

/**
 * @public
 */
export type PluginOptions = FlattenSchemasOptions;

const hasRef = (element: Element) => (element as ObjectElement).hasKey('$ref');

const adapter: FlattenSchemasAdapter = {
  createSchemaReference: ($ref: string, resource?: Element) => {
    const reference = new SchemaElement({ $ref });
    // a reference to components sits outside any $id, one inside a resource is relative to it
    const ancestorsSchemaIdentifiers =
      resource === undefined
        ? new ArrayElement()
        : cloneDeep(resource.getMetaProperty('ancestorsSchemaIdentifiers', new ArrayElement()));
    reference.setMetaProperty('ancestorsSchemaIdentifiers', ancestorsSchemaIdentifiers);
    return reference;
  },
  createComponents: () => new ComponentsElement(),
  createComponentsSchemas: () => new ComponentsSchemasElement(),
  operations: (pathItem: ObjectElement) => {
    const additionalOperations = pathItem.get('additionalOperations');
    return [
      ...[...flattenSchemasOperationFields, 'query'].map((field) => pathItem.get(field)),
      ...(isObjectElement(additionalOperations)
        ? additionalOperations.content.map((member) => (member as MemberElement).value)
        : []),
    ].filter(isOperationElement);
  },
  isReference: (element: Element) =>
    isReferenceElement(element) ||
    ((isPathItemElement(element) || isSchemaElement(element)) && hasRef(element)),
  isDiscriminator: (element: Element) => isDiscriminatorElement(element),
  isSchema: (element: Element) => isSchemaElement(element),
  resourceKeyword: '$id',
};

/**
 * Flattening of inline schemas, as swagger-parser's `flatten` option does.
 *
 * This transformation is not guided by the OpenAPI 3.2 specification.
 *
 * Inline schemas of request bodies, parameters and responses of the operations (including `query`
 * and `additionalOperations`), and inline object
 * schemas nested in properties of component schemas, are moved to `components/schemas` and
 * replaced with references to them. Names follow swagger-parser: the schema's `title`, or e.g.
 * `inline_response_200`, `pets_body`, `<Model>_<property>`. Internal references that pointed into
 * a moved schema are rewritten to its new location. Existing references are never resolved.
 *
 * The returned plugin carries `pluginName: 'flatten-schemas'`, so tools that apply it themselves
 * (apidom-reference `flatten`) can recognize it in `refractorOpts.plugins`.
 *
 * NOTE: this plugin is idempotent
 * @public
 */
const plugin = (options: PluginOptions = {}) =>
  Object.assign(
    () => ({
      visitor: {
        OpenApi3_2Element: {
          leave(element: OpenApi3_2Element) {
            flattenSchemas(element, adapter, options);
          },
        },
      },
    }),
    { pluginName: 'flatten-schemas' },
  );

export default plugin;
