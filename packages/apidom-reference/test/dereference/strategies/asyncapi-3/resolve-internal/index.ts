import { mediaTypes } from '@swagger-api/apidom-ns-asyncapi-3';

import {
  specifyResolveInternal,
  specifyResolveInternalMessages,
} from '../../../resolve-internal.ts';

describe('dereference', function () {
  context('strategies', function () {
    context('asyncapi-3', function () {
      context('given resolve.internal is false', function () {
        const options = {
          mediaType: mediaTypes.latest('json'),
          document: (schemas: Record<string, unknown>) => ({
            asyncapi: '3.0.0',
            info: { title: 't', version: '1' },
            channels: {},
            components: { schemas },
          }),
          location: ['components', 'schemas'],
        };

        specifyResolveInternal(options);
        specifyResolveInternalMessages({ mediaType: options.mediaType, asyncapi: '3.0.0' });
      });
    });
  });
});
