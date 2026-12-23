import { assert } from 'chai';
import { mediaTypes, JSONReferenceElement } from '@swagger-api/apidom-ns-openapi-2';

import {
  specifyResolveInternal,
  specifyResolveInternalEntryScope,
  specifyResolveInternalReplacement,
  dereferenceDocuments,
  assertLocalRefsResolve,
} from '../../../resolve-internal.ts';

describe('dereference', function () {
  context('strategies', function () {
    context('openapi-2', function () {
      context('given resolve.internal is false', function () {
        const options = {
          mediaType: mediaTypes.latest('json'),
          document: (definitions: Record<string, unknown>) => ({
            swagger: '2.0',
            info: { title: 't', version: '1' },
            paths: {},
            definitions,
          }),
          location: ['definitions'],
        };

        specifyResolveInternal(options);
        specifyResolveInternalReplacement({
          ...options,
          createReference: ($ref) => new JSONReferenceElement({ $ref }),
        });

        context('and internalScope is entry', function () {
          specifyResolveInternalEntryScope({ ...options, strategy: 'openapi-2' });
        });

        specify('should resolve local references in an imported Path Item', async function () {
          const info = { title: 't', version: '1' };
          const actual = await dereferenceDocuments(
            {
              'root.json': {
                swagger: '2.0',
                info,
                paths: { '/a': { $ref: './ext.json#/x-items/Item' } },
              },
              'ext.json': {
                swagger: '2.0',
                info,
                paths: {},
                'x-items': {
                  Item: {
                    get: {
                      parameters: [{ $ref: '#/parameters/Id' }],
                      responses: { '200': { $ref: '#/responses/Ok' } },
                    },
                  },
                },
                parameters: { Id: { in: 'query', name: 'id', type: 'string' } },
                responses: { Ok: { description: 'ok' } },
              },
            },
            { mediaType: options.mediaType },
          );
          assertLocalRefsResolve(actual);

          assert.deepEqual(actual.paths['/a'], {
            get: {
              parameters: [{ in: 'query', name: 'id', type: 'string' }],
              responses: { '200': { description: 'ok' } },
            },
          });
        });
      });
    });
  });
});
