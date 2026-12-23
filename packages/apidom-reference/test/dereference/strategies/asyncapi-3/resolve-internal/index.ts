import { assert } from 'chai';
import { mediaTypes } from '@swagger-api/apidom-ns-asyncapi-3';

import {
  specifyResolveInternal,
  dereferenceDocuments,
  assertLocalRefsResolve,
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
            components: { schemas },
          }),
          location: ['components', 'schemas'],
        };

        specifyResolveInternal(options);

        specify('should resolve local references in an imported message', async function () {
          const info = { title: 't', version: '1' };
          const actual = await dereferenceDocuments(
            {
              'root.json': {
                asyncapi: '3.0.0',
                info,
                channels: {},
                components: {
                  messages: { External: { $ref: './ext.json#/components/messages/Alias' } },
                },
              },
              'ext.json': {
                asyncapi: '3.0.0',
                info,
                channels: {},
                components: {
                  messages: {
                    Alias: { $ref: '#/components/messages/Message' },
                    Message: { payload: { $ref: '#/components/schemas/Payload' } },
                  },
                  schemas: { Payload: { type: 'string' } },
                },
              },
            },
            { mediaType: options.mediaType },
          );
          assertLocalRefsResolve(actual);

          assert.deepEqual(actual.components.messages, {
            External: { payload: { type: 'string' } },
          });
        });
      });
    });
  });
});
