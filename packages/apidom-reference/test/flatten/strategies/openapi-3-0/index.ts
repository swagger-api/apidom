import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assert } from 'chai';
import { toValue, some, isRefElement, RefElement } from '@swagger-api/apidom-core';
import { evaluate } from '@swagger-api/apidom-json-pointer/modern';
import {
  refractorPluginFlattenSchemas,
  isReferenceElement,
} from '@swagger-api/apidom-ns-openapi-3-0';

import {
  flatten,
  flattenApiDOM,
  dereference,
  parse,
  FlattenError,
  ReferenceSet,
} from '../../../../src/index.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const entryFilePath = path.join(__dirname, 'fixtures', 'entry.yaml');
const fixture = (name: string) => path.join(__dirname, 'fixtures', name, 'entry.yaml');

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

const expectedSchemas = {
  Local: { type: 'object', properties: { nested: ref('Local_nested') } },
  filter: { type: 'object', properties: { q: { type: 'string' } } },
  inline_response_200: {
    type: 'object',
    properties: { id: { type: 'integer' }, tag: ref('pets_tag') },
  },
  inline_response_201: { type: 'object', properties: { created: { type: 'boolean' } } },
  pets_tag: { type: 'object', properties: { label: { type: 'string' } } },
  pets_body: { type: 'object', properties: { id: { type: 'integer' }, tag: ref('pets_tag') } },
  Local_nested: { type: 'object', properties: { a: { type: 'string' } } },
};

describe('flatten', function () {
  context('strategies', function () {
    context('openapi-3-0', function () {
      specify('should inline external references, then flatten', async function () {
        const api = toValue((await flatten(entryFilePath)).api);
        const operations = api.paths['/pets'];

        assert.deepEqual(api.components.schemas, expectedSchemas);
        assert.deepEqual(Object.keys(api.components.schemas), Object.keys(expectedSchemas));
        assert.deepEqual(
          operations.get.responses['200'].content['application/json'].schema,
          ref('inline_response_200'),
        );
        assert.deepEqual(
          operations.get.responses['201'].content['application/json'].schema,
          ref('inline_response_201'),
        );
        assert.strictEqual(operations.get.responses['201'].description, 'created');
        assert.deepEqual(operations.get.parameters, [
          { name: 'filter', in: 'query', schema: ref('filter') },
        ]);
        assert.deepEqual(
          operations.post.requestBody.content['application/json'].schema,
          ref('pets_body'),
        );
        assert.deepEqual(
          operations.post.responses['200'].content['application/json'].schema,
          ref('Local'),
        );
      });

      specify('should create semantic references', async function () {
        const parseResult = await flatten(entryFilePath);
        const schema = evaluate(
          parseResult.api!,
          '/paths/~1pets/get/responses/200/content/application~1json/schema',
        );

        assert.isTrue(isReferenceElement(schema));
      });

      specify('should ignore the flatten plugin passed for parsing', async function () {
        const withPlugin = await flatten(entryFilePath, {
          parse: { parserOpts: { refractorOpts: { plugins: [refractorPluginFlattenSchemas()] } } },
        });

        // key order shows when the plugin ran: before resolution, Local_nested would come second
        assert.strictEqual(
          JSON.stringify(toValue(withPlugin.api)),
          JSON.stringify(toValue((await flatten(entryFilePath)).api)),
        );
      });

      specify('should flatten parsed ApiDOM without changing it', async function () {
        const parseResult = await parse(entryFilePath);
        const before = toValue(parseResult);
        const flattened = await flattenApiDOM(parseResult, {
          resolve: { baseURI: entryFilePath },
        });

        assert.deepEqual(toValue(parseResult), before);
        assert.deepEqual(toValue(flattened.api).components.schemas, expectedSchemas);
      });

      specify('should ignore a ReferenceSet passed for dereferencing', async function () {
        const parseResult = await flatten(entryFilePath, {
          dereference: { refSet: new ReferenceSet() },
        });

        assert.deepEqual(toValue(parseResult.api), toValue((await flatten(entryFilePath)).api));
      });

      context('given an external reference back into the entry document', function () {
        specify('should inline the referenced schema', async function () {
          const parseResult = await flatten(fixture('back-reference'));

          assert.deepEqual(toValue(parseResult.api).components.schemas, {
            Local: { type: 'object', properties: { name: { type: 'string' } } },
            inline_response_200: {
              type: 'object',
              properties: { local: ref('inline_response_200_local') },
            },
            inline_response_200_local: { type: 'object', properties: { name: { type: 'string' } } },
          });
        });
      });

      specify('should resolve a relative URI of the entry document', async function () {
        const relative = `./${path.relative(process.cwd(), entryFilePath)}`;
        const parseResult = await flatten(relative);

        assert.deepEqual(toValue(parseResult.api), toValue((await flatten(entryFilePath)).api));
      });

      context(
        'given a Path Item reference with a reference to the entry document inside',
        function () {
          specify(
            'should resolve the inner reference against the entry document',
            async function () {
              const parseResult = await flatten(fixture('path-item'));

              assert.deepEqual(toValue(parseResult.api).paths['/pets'], {
                get: { responses: { '200': { description: 'ok' } } },
                parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer' } }],
              });
            },
          );
        },
      );

      context('given a chain of references that ends in a cycle', function () {
        specify('should flatten the chain (ignore)', async function () {
          const parseResult = await flatten(fixture('chain'), {
            dereference: { circular: 'ignore' },
          });

          assert.deepEqual(toValue(parseResult.api).components.schemas, {
            inline_response_200: {
              type: 'object',
              properties: { child: ref('inline_response_200') },
            },
          });
        });

        specify('should end the cycle in a reference (replace)', async function () {
          const parseResult = await flatten(fixture('chain'), {
            dereference: { circular: 'replace' },
          });

          assert.isFalse(some(isRefElement, parseResult));
          assert.deepEqual(toValue(parseResult.api).components.schemas, {
            inline_response_200: {
              type: 'object',
              properties: { child: ref('inline_response_200_child_child') },
            },
            inline_response_200_child_child: {
              type: 'object',
              properties: { child: ref('inline_response_200_child_child') },
            },
          });
        });
      });

      specify(
        'should restore cycles when only another strategy has a custom circularReplacer',
        async function () {
          const parseResult = await flatten(
            path.join(__dirname, 'fixtures', 'circular', 'entry.yaml'),
            {
              dereference: {
                circular: 'replace',
                strategyOpts: {
                  'openapi-2': { circularReplacer: (refElement: RefElement) => refElement },
                },
              },
            },
          );

          assert.isFalse(some(isRefElement, parseResult));
        },
      );

      context(
        'given an external fragment with a chain of schema references that ends in a cycle',
        function () {
          specify('should not leave a reference unresolved (replace)', async function () {
            const parseResult = await flatten(fixture('fragment-chain'), {
              dereference: { circular: 'replace' },
            });

            assert.isFalse(some(isRefElement, parseResult));
            assert.deepEqual(toValue(parseResult.api).components.schemas, {
              inline_response_200: {
                type: 'object',
                properties: { child: ref('inline_response_200_child_child') },
              },
              inline_response_200_child_child: {
                type: 'object',
                properties: { child: ref('inline_response_200_child_child') },
              },
            });
          });
        },
      );

      context('given an external schema that is an array of itself', function () {
        (['ignore', 'replace'] as const).forEach((circular) => {
          specify(
            `should end the cycle in a reference to the extracted schema (${circular})`,
            async function () {
              const parseResult = await flatten(fixture('recursive-array'), {
                dereference: { circular },
              });

              assert.isFalse(some(isRefElement, parseResult));
              // serializable: no cyclic structure left
              assert.deepEqual(
                JSON.parse(JSON.stringify(toValue(parseResult.api))).components.schemas,
                {
                  inline_response_200: {
                    type: 'array',
                    items: { $ref: '#/components/schemas/inline_response_200' },
                  },
                },
              );
            },
          );
        });
      });

      context('given references to the entry document written with its URI', function () {
        specify(
          'should write them with a fragment only, which the plugin follows',
          async function () {
            const parseResult = await flatten(fixture('uri-references'));

            assert.deepEqual(toValue(parseResult.api).components.schemas, {
              Cat: { type: 'string' },
              Pet: {
                type: 'object',
                properties: {
                  idref: { $ref: '#/components/schemas/inline_response_200/properties/id' },
                  other: { type: 'string' },
                },
                discriminator: {
                  propertyName: 'kind',
                  mapping: { cat: '#/components/schemas/Cat' },
                },
              },
              inline_response_200: { type: 'object', properties: { id: { type: 'integer' } } },
            });
          },
        );
      });

      context('given a discriminator mapping in an external schema', function () {
        const ext = path.join(__dirname, 'fixtures', 'discriminator-mapping', 'ext.yaml');
        const entrySiblings = false;

        [{}, { resolve: { internal: false } }].forEach((options) => {
          specify(
            `should make it a reference to the external document (${JSON.stringify(options)})`,
            async function () {
              const parseResult = await flatten(fixture('discriminator-mapping'), options);

              // the mapping of what the reference carries itself is relative to the entry
              assert.deepEqual(toValue(parseResult.api).components.schemas, {
                Cat: { type: 'string', enum: ['entry-cat'] },
                inline_response_200: {
                  oneOf: [{ type: 'object', properties: { meow: { type: 'boolean' } } }],
                  discriminator: {
                    propertyName: 'kind',
                    mapping: {
                      cat: `${ext}#/components/schemas/Cat`,
                      dog: `${ext}#/components/schemas/Dog`,
                      fish: path.join(__dirname, 'fixtures', 'discriminator-mapping', 'fish.yaml'),
                    },
                  },
                },
                ...(entrySiblings
                  ? {
                      inline_response_200_1: {
                        oneOf: [{ type: 'object', properties: { meow: { type: 'boolean' } } }],
                        discriminator: {
                          propertyName: 'kind',
                          mapping: { entry: '#/components/schemas/Cat' },
                        },
                      },
                    }
                  : {}),
              });
            },
          );
        });
      });

      context('given a recursive external schema in a parameter of a Path Item', function () {
        (['ignore', 'replace'] as const).forEach((circular) => {
          specify(
            `should end the cycle in a reference, though nothing else is extracted (${circular})`,
            async function () {
              const parseResult = await flatten(fixture('path-parameter'), {
                dereference: { circular },
              });
              // serializable: no cyclic structure left
              const api = JSON.parse(JSON.stringify(toValue(parseResult.api)));

              assert.isFalse(some(isRefElement, parseResult));
              assert.deepEqual(api.paths['/nodes'].parameters[0].schema, {
                $ref: '#/components/schemas/inline_model',
              });
              assert.deepEqual(api.components.schemas, {
                inline_model: {
                  type: 'array',
                  items: { $ref: '#/components/schemas/inline_model' },
                },
              });
            },
          );
        });
      });

      context('given circular external references', function () {
        const circularEntry = path.join(__dirname, 'fixtures', 'circular', 'entry.yaml');
        const schemaOf = (response: any) => response.content['application/json'].schema;
        const schemasOf = (api: any) => api.components.schemas;
        const nameOf = ($ref: string) => $ref.slice('#/components/schemas/'.length);

        const assertCyclesEnded = (apiElement: any) => {
          // serializable: no cyclic structure and no RefElement left
          const api = JSON.parse(JSON.stringify(toValue(apiElement)));
          const schemas = schemasOf(api);

          const node = nameOf(schemaOf(api.paths['/nodes'].get.responses['200']).$ref);
          assert.deepEqual(schemas[node].properties.children.items, {
            $ref: `#/components/schemas/${node}`,
          });

          const pet = nameOf(schemaOf(api.paths['/pets'].get.responses['200']).$ref);
          const person = nameOf(schemas[pet].properties.owner.$ref);
          assert.deepEqual(schemas[person].properties.pets.items, {
            $ref: `#/components/schemas/${pet}`,
          });
        };

        (['ignore', 'replace'] as const).forEach((circular) => {
          specify(
            `should end cycles in references to the extracted schemas (${circular})`,
            async function () {
              const parseResult = await flatten(circularEntry, { dereference: { circular } });

              assertCyclesEnded(parseResult.api);
            },
          );
        });

        specify('should flatten dereferenced ApiDOM that has cycles', async function () {
          const dereferenced = await dereference(circularEntry, {
            dereference: { circular: 'ignore' },
          });
          const flattened = await flattenApiDOM(dereferenced, {
            resolve: { baseURI: circularEntry },
          });

          assertCyclesEnded(flattened.api);
        });

        specify('should leave the result of a custom circularReplacer alone', async function () {
          const circularReplacer = (refElement: RefElement) => {
            refElement.meta.set('custom', true);
            return refElement;
          };
          const parseResult = await flatten(circularEntry, {
            dereference: { circular: 'replace', circularReplacer },
          });

          assert.isTrue(
            some((element) => isRefElement(element) && element.meta.hasKey('custom'), parseResult),
          );
        });

        specify('should reject circular references with circular: error', async function () {
          try {
            await flatten(circularEntry, { dereference: { circular: 'error' } });
            assert.fail('should throw');
          } catch (error) {
            assert.instanceOf(error, FlattenError);
          }
        });
      });
    });
  });
});
