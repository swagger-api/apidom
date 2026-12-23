import { assert } from 'chai';
import { mediaTypes, ReferenceElement } from '@swagger-api/apidom-ns-asyncapi-2';

import {
  specifyResolveInternal,
  specifyResolveInternalReplacement,
  specifyResolveInternalMessages,
  dereferenceDocuments,
  baseURI,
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
        specifyResolveInternalReplacement({
          ...options,
          createReference: ($ref) => new ReferenceElement({ $ref }),
        });
        specifyResolveInternalMessages({ mediaType: options.mediaType, asyncapi: '2.6.0' });

        (['ignore', 'replace'] as const).forEach((circular) => {
          specify(
            `should point a cycle of Channel Items at its document when circular is ${circular}`,
            async function () {
              const info = { title: 't', version: '1' };
              const channel = (name: string) => ({ $ref: `#/components/channels/${name}` });
              const actual = await dereferenceDocuments(
                {
                  'root.json': {
                    asyncapi: '2.6.0',
                    info,
                    channels: { c: { $ref: './ext.json#/components/channels/A' } },
                  },
                  'ext.json': {
                    asyncapi: '2.6.0',
                    info,
                    channels: {},
                    components: { channels: { A: channel('B'), B: channel('A') } },
                  },
                },
                { mediaType: options.mediaType, circular },
              );

              assert.deepEqual(actual.channels, {
                c: { $ref: `${baseURI}ext.json#/components/channels/A` },
              });
            },
          );
        });
      });
    });
  });
});
