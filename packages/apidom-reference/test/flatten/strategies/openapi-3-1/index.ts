import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assert } from 'chai';
import { toValue, some, isRefElement, RefElement, ObjectElement } from '@swagger-api/apidom-core';
import { evaluate } from '@swagger-api/apidom-json-pointer/modern';
import { refractorPluginFlattenSchemas, isSchemaElement } from '@swagger-api/apidom-ns-openapi-3-1';

import {
  flatten,
  flattenApiDOM,
  dereference,
  parse,
  FlattenError,
  ReferenceSet,
  Resolver,
  File,
  url,
} from '../../../../src/index.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const entryFilePath = path.join(__dirname, 'fixtures', 'entry.yaml');
const fixture = (name: string) => path.join(__dirname, 'fixtures', name, 'entry.yaml');

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

const expectedSchemas = {
  Local: { type: 'object', properties: { nested: ref('Local_nested') } },
  inline_response_200: {
    type: 'object',
    properties: { id: { type: 'integer' }, tag: ref('pets_tag') },
  },
  inline_response_201: { type: 'object', properties: { created: { type: 'boolean' } } },
  pets_tag: { type: 'object', properties: { label: { type: 'string' } } },
  pets_body: { type: 'object', properties: { id: { type: 'integer' }, tag: ref('pets_tag') } },
  Local_nested: { type: 'object', properties: { a: { type: 'string' } } },
};

// resolvers share a name when they are of the same kind, which is what the tests rely on
class FunctionResolver extends Resolver {
  readonly accepts: (file: File) => boolean;

  readonly reader: (file: File) => Promise<Buffer>;

  constructor(accepts: (file: File) => boolean, reader: (file: File) => Promise<Buffer>) {
    super({ name: 'same' });
    this.accepts = accepts;
    this.reader = reader;
  }

  canRead(file: File) {
    return this.accepts(file);
  }

  read(file: File) {
    return this.reader(file);
  }
}

describe('flatten', function () {
  context('strategies', function () {
    context('openapi-3-1', function () {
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

        assert.isTrue(isSchemaElement(schema));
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

        assert.deepEqual(toValue(parseResult.api).components.schemas, expectedSchemas);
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

      context('given external references to the same target', function () {
        specify('should keep what each reference carries besides $ref', async function () {
          const parseResult = await flatten(fixture('siblings'));
          const schemaOf = (response: any) => response.content['application/json'].schema;
          const { responses } = toValue(parseResult.api).paths['/things'].get;

          assert.deepEqual(schemaOf(responses['200']), { type: 'string', minLength: 2 });
          assert.deepEqual(schemaOf(responses['201']), { type: 'string', minLength: 8 });
          assert.deepEqual(schemaOf(responses['202']), { type: 'string', minLength: 8 });
        });
      });

      context('given a schema reference inside a schema with $id', function () {
        specify('should resolve the reference against the $id', async function () {
          const parseResult = await flatten(fixture('scope'));

          // a reference with a fragment only would resolve inside the resource of the $id,
          // so nothing is extracted from inside it
          assert.deepEqual(toValue(parseResult.api).components.schemas, {
            Scoped: {
              $id: 'sub/base.json',
              type: 'object',
              properties: {
                shared: {
                  type: 'object',
                  properties: { origin: { type: 'string', enum: ['sub'] } },
                },
              },
            },
            inline_response_200: {
              type: 'object',
              properties: { origin: { type: 'string', enum: ['root'] } },
            },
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

      context('given references to resources embedded in the entry document', function () {
        specify('should leave them alone', async function () {
          const parseResult = await flatten(fixture('embedded'));

          assert.deepEqual(toValue(parseResult.api).components.schemas, {
            User: {
              type: 'object',
              properties: {
                profile: { $ref: 'urn:uuid:ee564b8a-7a87-4125-8c96-e9f123d6766f' },
                avatar: { $ref: 'urn:uuid:ee564b8a-7a87-4125-8c96-e9f123d6766f#avatar' },
              },
            },
            UserProfile: {
              $id: 'urn:uuid:ee564b8a-7a87-4125-8c96-e9f123d6766f',
              type: 'object',
              properties: { avatar: { $anchor: 'avatar', type: 'string' } },
            },
          });
        });
      });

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

      context('given a reference with siblings that have references', function () {
        specify('should resolve them against the document of the reference', async function () {
          const parseResult = await flatten(fixture('sibling-refs'));

          assert.deepEqual(toValue(parseResult.api).components.schemas, {
            Owner: { type: 'object', properties: { pet: ref('Owner_pet') } },
            Owner_pet: {
              type: 'object',
              properties: { name: { type: 'string', minLength: 1 } },
            },
          });
        });
      });

      context('given equal references in schemas with different $id', function () {
        specify(
          'should resolve the references inside them against their own $id',
          async function () {
            const parseResult = await flatten(fixture('scoped-siblings'));

            assert.deepEqual(toValue(parseResult.api).components.schemas, {
              A: {
                $id: 'a/base.json',
                type: 'object',
                properties: {
                  wrapped: {
                    type: 'object',
                    properties: { name: { type: 'string', enum: ['a'] } },
                  },
                },
              },
              B: {
                $id: 'b/base.json',
                type: 'object',
                properties: {
                  wrapped: {
                    type: 'object',
                    properties: { name: { type: 'string', enum: ['b'] } },
                  },
                },
              },
            });
          },
        );
      });

      context('given a cycle in a schema referenced with siblings', function () {
        specify('should keep the siblings out of the cycle (replace)', async function () {
          const parseResult = await flatten(fixture('cycle-siblings'), {
            dereference: { circular: 'replace' },
          });

          assert.deepEqual(toValue(parseResult.api).components.schemas, {
            inline_response_200: {
              type: 'object',
              properties: { child: ref('inline_response_200_child_child') },
              maxProperties: 1,
            },
            inline_response_200_child_child: {
              type: 'object',
              properties: { child: ref('inline_response_200_child_child') },
            },
          });
        });
      });

      context('given a cycle in a schema with an $id', function () {
        (['ignore', 'replace'] as const).forEach((circular) => {
          specify(
            `should end the cycle in a reference to the resource (${circular})`,
            async function () {
              const parseResult = await flatten(fixture('recursive-id'), {
                dereference: { circular },
              });

              assert.isFalse(some(isRefElement, parseResult));
              // serializable, and a reference with a fragment only would not resolve in the $id
              assert.deepEqual(
                JSON.parse(JSON.stringify(toValue(parseResult.api))).components.schemas,
                {
                  inline_response_200: {
                    $id: 'urn:node',
                    type: 'object',
                    properties: { child: { $ref: '#' } },
                  },
                },
              );
            },
          );
        });
      });

      context('given a reference with a query only', function () {
        specify('should resolve it against the entry document', async function () {
          const files: Record<string, string> = {
            'https://example.com/api?rev=1.yaml': [
              'openapi: 3.1.0',
              'info: {title: query, version: 1.0.0}',
              'components:',
              '  schemas:',
              '    Pet:',
              '      $ref: ?rev=2.yaml#/components/schemas/Pet',
            ].join('\n'),
            'https://example.com/api?rev=2.yaml': [
              'openapi: 3.1.0',
              'info: {title: query, version: 2.0.0}',
              'components:',
              '  schemas:',
              '    Pet:',
              '      type: object',
              '      properties:',
              '        name:',
              '          type: string',
            ].join('\n'),
          };
          const requested: string[] = [];
          const resolver = new FunctionResolver(
            (file) => file.uri in files,
            async (file) => {
              requested.push(file.uri);
              return Buffer.from(files[file.uri]);
            },
          );

          // in browsers, the URI of a query is not taken for a file system path
          const globals = globalThis as any;
          const { window: windowBefore, location: locationBefore } = globals;
          globals.window = globals;
          globals.location = new URL('https://example.com/');
          let parseResult;
          try {
            parseResult = await flatten('https://example.com/api?rev=1.yaml', {
              resolve: { resolvers: [resolver] },
            });
          } finally {
            globals.window = windowBefore;
            globals.location = locationBefore;
          }

          assert.deepEqual(requested, [
            'https://example.com/api?rev=1.yaml',
            'https://example.com/api?rev=2.yaml',
          ]);
          assert.deepEqual(toValue(parseResult.api).components.schemas, {
            Pet: { type: 'object', properties: { name: { type: 'string' } } },
          });
        });
      });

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
        const entrySiblings = true;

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

      context('given an external schema with an $id that refers to itself', function () {
        (['ignore', 'replace'] as const).forEach((circular) => {
          specify(
            `should end the cycle in a reference relative to it (${circular})`,
            async function () {
              const hash = await flatten(fixture('recursive-id-hash'), {
                dereference: { circular },
              });
              const defs = await flatten(fixture('resource-defs'), { dereference: { circular } });

              assert.isFalse(some(isRefElement, hash));
              assert.isFalse(some(isRefElement, defs));
              // serializable, and the references resolve inside the resource of the $id
              assert.deepEqual(JSON.parse(JSON.stringify(toValue(hash.api))).components.schemas, {
                inline_response_200: {
                  $id: 'https://example.com/node',
                  type: 'object',
                  properties: { child: { $ref: '#' } },
                },
              });
              assert.deepEqual(JSON.parse(JSON.stringify(toValue(defs.api))).components.schemas, {
                inline_response_200: {
                  $id: 'https://example.com/res',
                  type: 'object',
                  properties: {
                    root: { type: 'object', properties: { child: { $ref: '#/properties/root' } } },
                  },
                  $defs: {
                    Node: { type: 'object', properties: { child: { $ref: '#/properties/root' } } },
                  },
                },
              });
            },
          );
        });
      });

      specify('should fall back to the next resolver of the same name', async function () {
        const failing = new FunctionResolver(
          () => true,
          async () => {
            throw new Error('nope');
          },
        );
        const disk = new FunctionResolver(
          () => true,
          (file) => fs.readFile(url.toFileSystemPath(file.uri)),
        );

        const parseResult = await flatten(entryFilePath, {
          resolve: { resolvers: [failing, disk] },
        });

        assert.deepEqual(toValue(parseResult.api), toValue((await flatten(entryFilePath)).api));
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

      context('given dereferenced ApiDOM with a cycle next to an external reference', function () {
        specify('should end the cycle in a reference', async function () {
          const entry = fixture('cyclic-sibling');
          const parseResult = await parse(entry);
          const schema = evaluate(
            parseResult.api!,
            '/paths/~1a/get/responses/200/content/application~1json/schema',
          ) as ObjectElement;
          // what dereferencing a circular reference with circular: 'ignore' leaves
          const tree = schema.get('properties').get('tree') as ObjectElement;
          tree.get('properties').set('child', tree);

          const flattened = await flattenApiDOM(parseResult, { resolve: { baseURI: entry } });

          // serializable: no cyclic structure left
          assert.deepEqual(JSON.parse(JSON.stringify(toValue(flattened.api))).components.schemas, {
            inline_response_200: {
              type: 'object',
              properties: { tree: ref('inline_response_200_tree_child') },
            },
            inline_response_200_tree_child: {
              type: 'object',
              properties: { child: ref('inline_response_200_tree_child') },
            },
          });
        });
      });

      context('given references to the same target with a property named __proto__', function () {
        specify('should keep the siblings of each of them', async function () {
          const parseResult = await flatten(fixture('proto-property'));
          // toValue would lose the property, which assigning __proto__ turns into a prototype
          const typeOf = (name: string) =>
            toValue(
              evaluate(parseResult.api!, `/components/schemas/${name}/properties/__proto__/type`),
            );

          assert.deepEqual(
            Object.keys(toValue(evaluate(parseResult.api!, '/components/schemas'))),
            ['inline_response_200', 'inline_response_201'],
          );
          assert.strictEqual(typeOf('inline_response_200'), 'string');
          assert.strictEqual(typeOf('inline_response_201'), 'integer');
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
