import type { Element } from '@swagger-api/apidom-core';

import needsDowngrade from '../../json-schema-downgrade/detect.ts';
import openAPI30Profile from '../profile.ts';

/**
 * Whether a schema contains a construct that is invalid in an OpenAPI 3.0 Schema Object.
 */
export default (schema: Element): boolean => needsDowngrade(schema, openAPI30Profile);
