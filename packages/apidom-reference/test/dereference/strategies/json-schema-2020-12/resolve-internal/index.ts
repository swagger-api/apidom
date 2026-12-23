import { mediaTypes, JSONSchemaElement } from '@swagger-api/apidom-ns-json-schema-2020-12';

import {
  specifyResolveInternal,
  specifyResolveInternalReplacement,
  specifyResolveInternalIdentifiers,
} from '../../../resolve-internal.ts';

describe('dereference', function () {
  context('strategies', function () {
    context('json-schema-2020-12', function () {
      context('given resolve.internal is false', function () {
        const options = {
          mediaType: mediaTypes.latest('json'),
          document: ($defs: Record<string, unknown>) => ({
            $schema: 'https://json-schema.org/draft/2020-12/schema',
            $defs,
          }),
          location: ['$defs'],
          absoluteEntryReferences: true,
        };

        specifyResolveInternal(options);
        specifyResolveInternalReplacement({
          ...options,
          createReference: ($ref) => new JSONSchemaElement({ $ref }),
        });
        specifyResolveInternalIdentifiers(options);
      });
    });
  });
});
