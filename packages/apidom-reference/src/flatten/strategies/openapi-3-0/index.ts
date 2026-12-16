import { Element, ObjectElement, ParseResultElement } from '@swagger-api/apidom-core';
import {
  mediaTypes,
  isOpenApi3_0Element,
  isReferenceElement,
  isSchemaElement,
  isDiscriminatorElement,
  ReferenceElement,
  isPathItemElement,
  refractorPluginFlattenSchemas,
  createToolbox,
  keyMap,
  getNodeType,
} from '@swagger-api/apidom-ns-openapi-3-0';

import File from '../../../File.ts';
import FlattenStrategy, { FlattenStrategyOptions } from '../FlattenStrategy.ts';
import { flattenDocument, type FlattenToolkit } from '../../util.ts';
import type { ReferenceOptions } from '../../../options/index.ts';

export type { default as FlattenStrategy, FlattenStrategyOptions } from '../FlattenStrategy.ts';
export type { default as File, FileOptions } from '../../../File.ts';
export type {
  ReferenceOptions as ApiDOMReferenceOptions,
  ReferenceFlattenOptions as ApiDOMReferenceFlattenOptions,
} from '../../../options/index.ts';

const toolkit: FlattenToolkit = {
  name: 'openapi-3-0',
  mediaType: mediaTypes.latest('json'),
  isReference: (element: Element) =>
    isReferenceElement(element) ||
    (isPathItemElement(element) && (element as ObjectElement).hasKey('$ref')),
  isDiscriminator: (element: Element) => isDiscriminatorElement(element),
  isSchema: (element: Element) => isSchemaElement(element),
  createSchemaReference: (uri: string) => {
    const referenceElement = new ReferenceElement({ $ref: uri });
    referenceElement.setMetaProperty('referenced-element', 'schema');
    return referenceElement as unknown as ObjectElement;
  },
  plugin: refractorPluginFlattenSchemas,
  createToolbox,
  keyMap,
  getNodeType,
};

/**
 * @public
 */
export interface OpenAPI3_0FlattenStrategyOptions extends Omit<FlattenStrategyOptions, 'name'> {}

/**
 * Flattens OpenAPI 3.0.x documents.
 * @public
 */
class OpenAPI3_0FlattenStrategy extends FlattenStrategy {
  constructor(options?: OpenAPI3_0FlattenStrategyOptions) {
    super({ ...(options ?? {}), name: 'openapi-3-0' });
  }

  canFlatten(file: File): boolean {
    // assert by media type
    if (file.mediaType !== 'text/plain') {
      return mediaTypes.includes(file.mediaType);
    }

    // assert by inspecting ApiDOM
    return isOpenApi3_0Element(file.parseResult?.result);
  }

  async flatten(file: File, options: ReferenceOptions): Promise<ParseResultElement> {
    return flattenDocument(file, options, toolkit);
  }
}

export default OpenAPI3_0FlattenStrategy;
