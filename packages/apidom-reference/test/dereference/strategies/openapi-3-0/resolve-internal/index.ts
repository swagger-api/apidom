import { mediaTypes, ReferenceElement } from '@swagger-api/apidom-ns-openapi-3-0';

import {
  specifyResolveInternal,
  specifyResolveInternalReplacement,
  specifyResolveInternalExamples,
  specifyResolveInternalPathItems,
  specifyResolveInternalEntryScope,
  specifyResolveInternalReferenceObjects,
} from '../../../resolve-internal.ts';

describe('dereference', function () {
  context('strategies', function () {
    context('openapi-3-0', function () {
      context('given resolve.internal is false', function () {
        const options = {
          mediaType: mediaTypes.latest('json'),
          document: (schemas: Record<string, unknown>) => ({
            openapi: '3.0.3',
            info: { title: 't', version: '1' },
            paths: {},
            components: { schemas },
          }),
          location: ['components', 'schemas'],
        };

        specifyResolveInternal(options);
        specifyResolveInternalReplacement({
          ...options,
          createReference: ($ref) => new ReferenceElement({ $ref }),
        });
        specifyResolveInternalExamples({ mediaType: options.mediaType, openapi: '3.0.3' });
        specifyResolveInternalPathItems({ mediaType: options.mediaType, openapi: '3.0.3' });

        context('and internalScope is entry', function () {
          specifyResolveInternalEntryScope({ ...options, strategy: 'openapi-3-0' });
        });
        specifyResolveInternalReferenceObjects({ mediaType: options.mediaType, openapi: '3.0.3' });
      });
    });
  });
});
