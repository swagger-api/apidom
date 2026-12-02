import { Element, ObjectElement, ParseResultElement } from '@swagger-api/apidom-core';
import {
  mediaTypes,
  isSwaggerElement,
  isReferenceElement,
  isPathItemElement,
  isJSONReferenceElement,
  isSchemaElement,
  JSONReferenceElement,
  refractorPluginFlattenSchemas,
  createToolbox,
  keyMap,
  getNodeType,
} from '@swagger-api/apidom-ns-openapi-2';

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
  name: 'openapi-2',
  mediaType: mediaTypes.latest('json'),
  isReference: (element: Element) =>
    isReferenceElement(element) ||
    isJSONReferenceElement(element) ||
    (isPathItemElement(element) && (element as ObjectElement).hasKey('$ref')),
  isSchema: (element: Element) => isSchemaElement(element),
  createSchemaReference: (uri: string) => {
    const referenceElement = new JSONReferenceElement({ $ref: uri });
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
export interface OpenAPI2FlattenStrategyOptions extends Omit<FlattenStrategyOptions, 'name'> {}

/**
 * Flattens OpenAPI 2.0 documents.
 * @public
 */
class OpenAPI2FlattenStrategy extends FlattenStrategy {
  constructor(options?: OpenAPI2FlattenStrategyOptions) {
    super({ ...(options ?? {}), name: 'openapi-2' });
  }

  canFlatten(file: File): boolean {
    // assert by media type
    if (file.mediaType !== 'text/plain') {
      return mediaTypes.includes(file.mediaType);
    }

    // assert by inspecting ApiDOM
    return isSwaggerElement(file.parseResult?.result);
  }

  async flatten(file: File, options: ReferenceOptions): Promise<ParseResultElement> {
    return flattenDocument(file, options, toolkit);
  }
}

export default OpenAPI2FlattenStrategy;
