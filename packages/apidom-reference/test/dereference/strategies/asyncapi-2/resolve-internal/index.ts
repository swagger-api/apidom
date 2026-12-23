import { mediaTypes } from '@swagger-api/apidom-ns-asyncapi-2';

import {
  specifyResolveInternal,
  specifyResolveInternalMessages,
} from '../../../resolve-internal.ts';

describe('dereference', function () {
  context('strategies', function () {
    context('asyncapi-2', function () {
      context('given resolve.internal is false', function () {
        const options = {
          mediaType: mediaTypes.latest('json'),
          document: (schemas: Record<string, unknown>) => ({
            asyncapi: '2.6.0',
            info: { title: 't', version: '1' },
            channels: {},
            components: { schemas },
          }),
          location: ['components', 'schemas'],
        };

        specifyResolveInternal(options);
        specifyResolveInternalMessages({ mediaType: options.mediaType, asyncapi: '2.6.0' });
      });
    });
  });
});
