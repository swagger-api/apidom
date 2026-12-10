import type { ApiDOMErrorOptions } from '@swagger-api/apidom-error';

import YamlError from './YamlError.ts';

/**
 * Why an alias couldn't be resolved.
 *  - `unresolved`: no anchor with the alias name precedes the alias in the document
 *  - `recursive`: the alias refers to an anchor whose node is still being built
 *  - `limit`: resolving the alias would exceed the alias expansion limit
 * @public
 */
export type YamlReferenceErrorReason = 'unresolved' | 'recursive' | 'limit';

/**
 * @public
 */
export interface YamlReferenceErrorOptions extends ApiDOMErrorOptions {
  readonly reason?: YamlReferenceErrorReason;
  readonly aliasName?: string;
  readonly node?: unknown;
}

/**
 * @public
 */
class YamlReferenceError extends YamlError {
  public readonly reason?: YamlReferenceErrorReason;

  public readonly aliasName?: string;

  public readonly node?: unknown;

  constructor(message?: string, structuredOptions?: YamlReferenceErrorOptions) {
    super(message, structuredOptions);

    if (typeof structuredOptions !== 'undefined') {
      this.reason = structuredOptions.reason;
      this.aliasName = structuredOptions.aliasName;
      this.node = structuredOptions.node;
    }
  }
}

export default YamlReferenceError;
