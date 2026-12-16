import {
  isSwaggerElement,
  mediaTypes as openAPI2MediaTypes,
} from '@swagger-api/apidom-ns-openapi-2';

import JSONSchemaDowngradeStrategy from '../json-schema-downgrade/strategy.ts';
import openAPI2Profile from './profile.ts';

/**
 * Converts JSON Schema 2020-12 (and other JSON Schema dialects) used in an OpenAPI 2.0 document
 * into OpenAPI 2.0 Schema Objects. External references are inlined and converted.
 * @public
 */
class JSONSchema202012ToOpenAPI2ConvertStrategy extends JSONSchemaDowngradeStrategy {
  protected readonly profile = openAPI2Profile;

  protected readonly mediaTypes = openAPI2MediaTypes;

  protected readonly dereferenceStrategy = 'openapi-2';

  constructor() {
    super({ name: 'json-schema-2020-12-to-openapi-2' });
  }

  // eslint-disable-next-line class-methods-use-this
  protected isSourceElement(element: unknown): boolean {
    return isSwaggerElement(element);
  }
}

export default JSONSchema202012ToOpenAPI2ConvertStrategy;
