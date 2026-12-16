import { ArrayElement, Element, ObjectElement, ParseResultElement } from '@swagger-api/apidom-core';
import {
  mediaTypes,
  isOpenApi3_2Element,
  isReferenceElement,
  isPathItemElement,
  isSchemaElement,
  SchemaElement,
  refractorPluginFlattenSchemas,
  createToolbox,
  keyMap,
  getNodeType,
} from '@swagger-api/apidom-ns-openapi-3-2';
import { isDiscriminatorElement } from '@swagger-api/apidom-ns-openapi-3-0';

import File from '../../../File.ts';
import FlattenStrategy, { FlattenStrategyOptions } from '../FlattenStrategy.ts';
import {
  resolveSchema$refField,
  resolveSchema$idField,
} from '../../../dereference/strategies/openapi-3-2/util.ts';
import { flattenDocument, type FlattenToolkit } from '../../util.ts';
import type { ReferenceOptions } from '../../../options/index.ts';

export type { default as FlattenStrategy, FlattenStrategyOptions } from '../FlattenStrategy.ts';
export type { default as File, FileOptions } from '../../../File.ts';
export type {
  ReferenceOptions as ApiDOMReferenceOptions,
  ReferenceFlattenOptions as ApiDOMReferenceFlattenOptions,
} from '../../../options/index.ts';

const toolkit: FlattenToolkit = {
  name: 'openapi-3-2',
  mediaType: mediaTypes.latest('json'),
  isReference: (element: Element) =>
    isReferenceElement(element) ||
    ((isPathItemElement(element) || isSchemaElement(element)) &&
      (element as ObjectElement).hasKey('$ref')),
  // a Schema `$ref` resolves against the `$id` of the schemas around it
  resolveReference: (element: Element, baseURI: string) =>
    isSchemaElement(element) && element.meta.hasKey('ancestorsSchemaIdentifiers')
      ? resolveSchema$refField(baseURI, element)
      : undefined,
  // the `$id` of a Schema resolves against the `$id` of the schemas around it
  resolveIdentifier: (element: Element, baseURI: string) =>
    isSchemaElement(element) && element.meta.hasKey('ancestorsSchemaIdentifiers')
      ? resolveSchema$idField(baseURI, element)
      : undefined,
  isDiscriminator: (element: Element) => isDiscriminatorElement(element),
  isSchema: (element: Element) => isSchemaElement(element),
  createSchemaReference: (uri: string) => {
    const schemaElement = new SchemaElement({ $ref: uri });
    schemaElement.setMetaProperty('ancestorsSchemaIdentifiers', new ArrayElement());
    return schemaElement as unknown as ObjectElement;
  },
  plugin: refractorPluginFlattenSchemas,
  createToolbox,
  keyMap,
  getNodeType,
};

/**
 * @public
 */
export interface OpenAPI3_2FlattenStrategyOptions extends Omit<FlattenStrategyOptions, 'name'> {}

/**
 * Flattens OpenAPI 3.2.x documents.
 * @public
 */
class OpenAPI3_2FlattenStrategy extends FlattenStrategy {
  constructor(options?: OpenAPI3_2FlattenStrategyOptions) {
    super({ ...(options ?? {}), name: 'openapi-3-2' });
  }

  canFlatten(file: File): boolean {
    // assert by media type
    if (file.mediaType !== 'text/plain') {
      return mediaTypes.includes(file.mediaType);
    }

    // assert by inspecting ApiDOM
    return isOpenApi3_2Element(file.parseResult?.result);
  }

  async flatten(file: File, options: ReferenceOptions): Promise<ParseResultElement> {
    return flattenDocument(file, options, toolkit);
  }
}

export default OpenAPI3_2FlattenStrategy;
