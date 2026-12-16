import { Element, ObjectElement } from '@swagger-api/apidom-core';

import OpenApi3_0Element from '../../../elements/OpenApi3-0.ts';
import ComponentsElement from '../../../elements/Components.ts';
import ReferenceElement from '../../../elements/Reference.ts';
import ComponentsSchemasElement from '../../../elements/nces/ComponentsSchemas.ts';
import {
  isDiscriminatorElement,
  isOperationElement,
  isPathItemElement,
  isReferenceElement,
  isSchemaElement,
} from '../../../predicates.ts';
import flattenSchemas, {
  operationFields,
  type FlattenSchemasAdapter,
  type FlattenSchemasOptions,
} from './flatten.ts';

/**
 * @public
 */
export type PluginOptions = FlattenSchemasOptions;

const adapter: FlattenSchemasAdapter = {
  createSchemaReference($ref: string) {
    const referenceElement = new ReferenceElement({ $ref });
    referenceElement.setMetaProperty('referenced-element', 'schema');
    return referenceElement;
  },
  createComponents: () => new ComponentsElement(),
  createComponentsSchemas: () => new ComponentsSchemasElement(),
  operations: (pathItem: ObjectElement) =>
    operationFields.map((field) => pathItem.get(field)).filter(isOperationElement),
  isReference: (element: Element) =>
    isReferenceElement(element) ||
    (isPathItemElement(element) && (element as ObjectElement).hasKey('$ref')),
  isDiscriminator: (element: Element) => isDiscriminatorElement(element),
  isSchema: (element: Element) => isSchemaElement(element),
};

/**
 * Flattening of inline schemas, as swagger-parser's `flatten` option does.
 *
 * This transformation is not guided by the OpenAPI 3.0 specification.
 *
 * Inline schemas of request bodies, parameters and responses of the operations, and inline object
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
        OpenApi3_0Element: {
          leave(element: OpenApi3_0Element) {
            flattenSchemas(element, adapter, options);
          },
        },
      },
    }),
    { pluginName: 'flatten-schemas' },
  );

export default plugin;
