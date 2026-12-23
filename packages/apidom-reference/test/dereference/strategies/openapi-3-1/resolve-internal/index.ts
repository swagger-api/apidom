import { mediaTypes, SchemaElement } from '@swagger-api/apidom-ns-openapi-3-1';

import {
  specifyResolveInternal,
  specifyResolveInternalReplacement,
  specifyResolveInternalExamples,
  specifyResolveInternalSiblings,
  specifyResolveInternalReferenceObjects,
  specifyResolveInternalPathItems,
  specifyResolveInternalIdentifiers,
} from '../../../resolve-internal.ts';

describe('dereference', function () {
  context('strategies', function () {
    context('openapi-3-1', function () {
      context('given resolve.internal is false', function () {
        const options = {
          mediaType: mediaTypes.latest('json'),
          document: (schemas: Record<string, unknown>) => ({
            openapi: '3.1.0',
            info: { title: 't', version: '1' },
            paths: {},
            components: { schemas },
          }),
          location: ['components', 'schemas'],
          absoluteEntryReferences: true,
        };

        specifyResolveInternal(options);
        specifyResolveInternalReplacement({
          ...options,
          createReference: ($ref) => new SchemaElement({ $ref }),
        });
        specifyResolveInternalExamples({ mediaType: options.mediaType, openapi: '3.1.0' });
        specifyResolveInternalSiblings({ mediaType: options.mediaType, openapi: '3.1.0' });
        specifyResolveInternalReferenceObjects({ mediaType: options.mediaType, openapi: '3.1.0' });
        specifyResolveInternalPathItems({ mediaType: options.mediaType, openapi: '3.1.0' });
        specifyResolveInternalIdentifiers(options);
      });
    });
  });
});
