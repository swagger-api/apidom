import {
  isOpenApi3_0Element,
  mediaTypes as openAPI3_0MediaTypes,
} from '@swagger-api/apidom-ns-openapi-3-0';

import JSONSchemaDowngradeStrategy from '../json-schema-downgrade/strategy.ts';
import openAPI30Profile from './profile.ts';

/**
 * Converts JSON Schema 2020-12 (and other JSON Schema dialects) used in an OpenAPI 3.0.x
 * document into OpenAPI 3.0 Schema Objects. External references are inlined and converted.
 * @public
 */
class JSONSchema202012ToOpenAPI30ConvertStrategy extends JSONSchemaDowngradeStrategy {
  protected readonly profile = openAPI30Profile;

  protected readonly mediaTypes = openAPI3_0MediaTypes;

  protected readonly dereferenceStrategy = 'openapi-3-0';

  constructor() {
    super({ name: 'json-schema-2020-12-to-openapi-3-0' });
  }

  // eslint-disable-next-line class-methods-use-this
  protected isSourceElement(element: unknown): boolean {
    return isOpenApi3_0Element(element);
  }

  // eslint-disable-next-line class-methods-use-this
  protected dereferenceStrategyOpts(): Record<string, unknown> {
    return { dereferenceExamples: false, dereferenceLinks: false };
  }
}

export default JSONSchema202012ToOpenAPI30ConvertStrategy;
