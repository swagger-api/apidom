import type { Element } from '@swagger-api/apidom-core';

import downgrade, { DowngradeLocation, Warnings } from '../../json-schema-downgrade/index.ts';
import openAPI30Profile from '../profile.ts';

export {
  REF_SPLIT_META,
  baseURIAt,
  buildIdentifierIndex,
  createWarnings,
  rewriteIdentifierRefs,
  setStringValue,
} from '../../json-schema-downgrade/index.ts';
export type {
  DowngradeLocation,
  IdentifierIndex,
  Warnings,
} from '../../json-schema-downgrade/index.ts';

/**
 * Converts one schema into an OpenAPI 3.0 Schema Object (see the shared `downgradeSchema`).
 */
const downgradeSchema = (schema: Element, warnings: Warnings, location?: DowngradeLocation) =>
  downgrade(schema, warnings, openAPI30Profile, location);

export default downgradeSchema;
