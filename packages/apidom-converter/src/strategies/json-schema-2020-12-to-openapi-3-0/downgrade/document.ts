import type { Element } from '@swagger-api/apidom-core';

import downgradeSchemasInDocument from '../../json-schema-downgrade/document.ts';
import openAPI30Profile from '../profile.ts';
import type { Warnings } from '../../json-schema-downgrade/warnings.ts';

export { elementAt, forEachElement, replaceAt } from '../../json-schema-downgrade/document.ts';

/**
 * Converts the schemas at the given pointers of a document into OpenAPI 3.0 Schema Objects and
 * rewrites the internal references whose targets moved (see the shared module).
 */
export default (
  document: Element,
  documentURI: string,
  schemaPointers: ReadonlyArray<readonly string[]>,
  warnings: Warnings,
): void =>
  downgradeSchemasInDocument(document, documentURI, schemaPointers, warnings, openAPI30Profile);
