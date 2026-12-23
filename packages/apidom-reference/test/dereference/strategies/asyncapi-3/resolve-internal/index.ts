import { assert } from 'chai';
import { mediaTypes, ReferenceElement } from '@swagger-api/apidom-ns-asyncapi-3';

import {
  specifyResolveInternal,
  specifyResolveInternalReplacement,
  specifyResolveInternalMessages,
  dereferenceDocuments,
  assertLocalRefsResolve,
  baseURI,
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
        specifyResolveInternalReplacement({
          ...options,
          createReference: ($ref) => new ReferenceElement({ $ref }),
        });
        specifyResolveInternalMessages({ mediaType: options.mediaType, asyncapi: '3.0.0' });
      });

      context('given payload and headers references in a bare fragment', function () {
        const mediaType = mediaTypes.latest('json');
        const info = { title: 't', version: '1' };
        const ref = (name: string, file = '') => ({ $ref: `${file}#/components/schemas/${name}` });
        const schemaFormat = mediaTypes.latest();
        const object = (name: unknown) => ({ type: 'object', properties: { name } });
        const string = { type: 'string' };
        const targets = {
          'a Schema Object': { written: object(ref('Name')), expected: object(string) },
          'a Multi Format Schema Object': {
            written: { schemaFormat, schema: object(ref('Name')) },
            expected: { schemaFormat, schema: object(string) },
          },
        };
        const holders = {
          'message payload': { section: 'messages', field: 'payload' },
          'message headers': { section: 'messages', field: 'headers' },
          'message trait headers': { section: 'messageTraits', field: 'headers' },
        };

        Object.entries(holders).forEach(([holder, { section, field }]) => {
          Object.entries(targets).forEach(([target, { written, expected }]) => {
            [false, true].forEach((internal) => {
              specify(
                `should resolve ${holder} pointing at ${target} when internal is ${internal}`,
                async function () {
                  const actual = await dereferenceDocuments(
                    {
                      'root.json': {
                        asyncapi: '3.0.0',
                        info,
                        components: {
                          [section]: {
                            External: { $ref: `./ext.json#/components/${section}/Holder` },
                          },
                        },
                      },
                      'ext.json': {
                        components: {
                          [section]: { Holder: { [field]: ref('Target') } },
                          schemas: { Target: written, Name: string },
                        },
                      },
                    },
                    { mediaType, internal },
                  );
                  assertLocalRefsResolve(actual);

                  assert.deepEqual(actual.components[section], {
                    External: { [field]: expected },
                  });
                },
              );
            });
          });
        });

        specify('should keep references local to the entry document', async function () {
          const components = {
            messages: { Local: { payload: ref('Target'), headers: ref('Target') } },
            messageTraits: { Local: { headers: ref('Target') } },
            schemas: { Target: string },
          };
          const actual = await dereferenceDocuments(
            { 'root.json': { asyncapi: '3.0.0', info, components } },
            { mediaType },
          );

          assert.deepEqual(actual.components, components);
        });

        specify(
          'should point a recursive Multi Format Schema Object at its document',
          async function () {
            const actual = await dereferenceDocuments(
              {
                'root.json': {
                  asyncapi: '3.0.0',
                  info,
                  components: {
                    messages: { External: { $ref: './ext.json#/components/messages/Holder' } },
                  },
                },
                'ext.json': {
                  components: {
                    messages: { Holder: { payload: ref('Node') } },
                    schemas: { Node: { schemaFormat, schema: object(ref('Node')) } },
                  },
                },
              },
              { mediaType },
            );
            assertLocalRefsResolve(actual);

            assert.deepEqual(actual.components.messages.External.payload, {
              schemaFormat,
              schema: object(ref('Node', `${baseURI}ext.json`)),
            });
          },
        );
      });
    });
  });
});
