import { mediaTypes } from '@swagger-api/apidom-ns-openapi-3-2';

import {
  specifyResolveInternal,
  specifyResolveInternalReferenceObjects,
  specifyResolveInternalPathItems,
  specifyResolveInternalIdentifiers,
} from '../../../resolve-internal.ts';

describe('dereference', function () {
  context('strategies', function () {
    context('openapi-3-2', function () {
      context('given resolve.internal is false', function () {
        const options = {
          mediaType: mediaTypes.latest('json'),
          document: (schemas: Record<string, unknown>) => ({
            openapi: '3.2.0',
            info: { title: 't', version: '1' },
            paths: {},
            components: { schemas },
          }),
          location: ['components', 'schemas'],
        };

        specifyResolveInternal(options);
        specifyResolveInternalReferenceObjects({ mediaType: options.mediaType, openapi: '3.2.0' });
        specifyResolveInternalPathItems({ mediaType: options.mediaType, openapi: '3.2.0' });
        specifyResolveInternalIdentifiers(options);
      });
    });
  });
});
