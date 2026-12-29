import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assert } from 'chai';
import {
  ObjectElement,
  ParseResultElement,
  isParseResultElement,
  toValue,
} from '@swagger-api/apidom-core';
import { mediaTypes as openAPI2MediaTypes } from '@swagger-api/apidom-ns-openapi-2';
import { mediaTypes as openAPI30MediaTypes } from '@swagger-api/apidom-ns-openapi-3-0';
import { File, dereferenceApiDOM, parse } from '@swagger-api/apidom-reference';

import convert, { ConvertError, convertApiDOM } from '../../../src/index.ts';
import defaultOptions from '../../../src/options/index.ts';
import JSONSchema202012ToOpenAPI2ConvertStrategy from '../../../src/strategies/json-schema-2020-12-to-openapi-2/index.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(__dirname, 'fixtures');
const target = openAPI2MediaTypes.findBy('2.0', 'json');

const convertFixture = (name: string, options: Record<string, unknown> = {}) =>
  convert(path.join(fixtures, name), { convert: { targetMediaType: target }, ...options });

const codes = (parseResult: any): string[] =>
  parseResult.annotations.map((annotation: any) => toValue(annotation.attributes.get('code')));

const replaceWithRef = (refElement: any) => {
  const ref = String(toValue(refElement.meta.get('$ref')));
  const uri = toValue(refElement.meta.get('uri'));
  const hashIndex = ref.indexOf('#');
  return new ObjectElement({ $ref: hashIndex === -1 ? uri : `${uri}${ref.slice(hashIndex)}` });
};

describe('converter', function () {
  context('strategies', function () {
    context('json-schema-2020-12-to-openapi-2', function () {
      context('canConvert', function () {
        const strategy = new JSONSchema202012ToOpenAPI2ConvertStrategy();
        const file = new File({ uri: '/swagger.json', mediaType: 'text/plain' });

        specify('should accept OpenAPI 2.0 source and target media types', function () {
          const options = {
            ...defaultOptions,
            convert: {
              ...defaultOptions.convert,
              sourceMediaType: target,
              targetMediaType: target,
            },
          };

          assert.isTrue(strategy.canConvert(file, options));
        });

        specify('should reject an OpenAPI 3.0 target', function () {
          const options = {
            ...defaultOptions,
            convert: {
              ...defaultOptions.convert,
              sourceMediaType: target,
              targetMediaType: openAPI30MediaTypes.latest('json'),
            },
          };

          assert.isFalse(strategy.canConvert(file, options));
        });
      });

      context('given schemas in the document and in external files', function () {
        let parseResult: ParseResultElement;
        let api: any;

        before(async function () {
          parseResult = await convertFixture(path.join('external', 'entry.yaml'));
          api = toValue(parseResult.api);
        });

        specify('should return a ParseResultElement', function () {
          assert.isTrue(isParseResultElement(parseResult));
          assert.strictEqual(api.swagger, '2.0');
        });

        specify('should convert schemas of the entry document', function () {
          assert.deepEqual(api.definitions.Local, { type: 'string', 'x-nullable': true });
          assert.deepEqual(api.definitions.Plain, { type: 'string', description: 'plain' });
        });

        specify('should inline and convert external schemas', function () {
          assert.deepEqual(api.definitions.Pet, {
            type: 'object',
            required: ['id'],
            properties: {
              id: { type: 'integer', exclusiveMinimum: true, minimum: 0 },
              tag: { type: 'string', example: 'dog', 'x-nullable': true },
              owner: { $ref: '#/definitions/Plain' },
            },
          });
        });

        specify('should keep references within the entry document', function () {
          assert.deepEqual(api.paths['/pets'].get.responses['200'].schema.items, {
            $ref: '#/definitions/Pet',
          });
        });

        specify('should inline external Parameters and Path Items', function () {
          assert.deepEqual(api.paths['/pets'].get.parameters, [
            { name: 'limit', in: 'query', type: 'integer' },
          ]);
          assert.deepEqual(api.paths['/pets/{id}'].parameters[0].name, 'id');
          assert.deepEqual(
            api.paths['/pets/{id}'].get.responses['200'].schema,
            api.definitions.Pet,
          );
        });

        specify('should rebase references back into the entry document', function () {
          assert.deepEqual(api.paths['/pets/{id}'].get.responses['404'].schema, {
            $ref: '#/definitions/Plain',
          });
        });

        specify('should report the null types it moved to x-nullable', function () {
          assert.deepEqual(codes(parseResult), ['nullable-extension', 'nullable-extension']);
          assert.include(
            toValue(parseResult.annotations.get(1)),
            path.join(fixtures, 'external', 'schemas.yaml'),
          );
        });
      });

      context('given a plain OpenAPI 2.0 document', function () {
        specify('should leave it unchanged and report nothing', async function () {
          const fixture = path.join(fixtures, 'plain.json');
          const parsed = await parse(fixture, { parse: { mediaType: target } });
          const parseResult = await convertFixture('plain.json');

          assert.deepEqual(toValue(parseResult.api), toValue(parsed.api));
          assert.lengthOf(parseResult.annotations, 0);
        });
      });

      context('given array schemas without items', function () {
        specify('should add items to every array', async function () {
          const parseResult = await convertFixture('array-items.json');
          const api = toValue(parseResult.api) as any;

          assert.deepEqual(api.definitions, {
            Plain: { type: 'array', items: {} },
            Nested: { type: 'object', properties: { tags: { type: 'array', items: {} } } },
            Typed: { type: 'array', items: { type: 'string' } },
          });
          assert.deepEqual(api.paths['/tags'].get.responses['200'].schema, {
            type: 'array',
            items: {},
          });
          assert.deepEqual(codes(parseResult), []);
        });
      });

      context('given boolean schemas in schema fields', function () {
        specify('should convert them to Schema Objects', async function () {
          const api = toValue((await convertFixture('boolean-slots.json')).api) as any;
          const never = { allOf: [{ type: 'string' }, { type: 'number' }] };

          assert.deepEqual(api.definitions, { Never: never, Any: {} });
          assert.deepEqual(api.paths['/a'].post.parameters[0].schema, {});
          assert.deepEqual(api.paths['/a'].post.responses['200'].schema, never);
        });
      });

      context('given an external parent schema with discriminator', function () {
        specify('should report that it was inlined', async function () {
          const parseResult = await convertFixture(path.join('discriminator', 'entry.json'));

          assert.deepEqual(codes(parseResult), ['discriminator-inlined']);
        });
      });

      context('given a discriminator in the OpenAPI 3.0 object form', function () {
        specify('should not run the OpenAPI 3.0 discriminator checks', async function () {
          const parseResult = await convertFixture(path.join('discriminator', 'object-form.json'));

          assert.deepEqual(codes(parseResult), []);
        });
      });

      context(
        'given an $anchor repeated in a Link requestBody of an external OpenAPI 3.1 document',
        function () {
          specify('should resolve the $ref to the schema, not to the data', async function () {
            const parseResult = await convertFixture(
              path.join('openapi-3-1-external', 'entry.json'),
            );
            const api = toValue(parseResult.api) as any;

            assert.deepEqual(api.definitions.Owner, {
              type: 'object',
              properties: {
                pet: { type: 'object', properties: { name: { type: 'string' } } },
              },
            });
            assert.deepEqual(codes(parseResult), ['dropped-keyword']);
          });
        },
      );

      context('given an internal reference that does not resolve', function () {
        specify('should report it', async function () {
          const parseResult = await convertFixture('unresolved.json');

          assert.include(codes(parseResult), 'unresolved-reference');
        });
      });

      context('given a circular external schema', function () {
        const fixture = path.join('circular', 'entry.json');

        specify('should warn under circular "ignore"', async function () {
          const parseResult = await convertFixture(fixture);

          assert.include(codes(parseResult), 'circular-reference');
        });

        specify(
          'should produce a serializable document under circular "ignore"',
          async function () {
            const result: any = await convertFixture(fixture);
            const serialized = JSON.parse(JSON.stringify(toValue(result.api)));

            assert.include(
              result.annotations.map((annotation: any) => toValue(annotation)),
              `The reference "${path.join(fixtures, 'circular', 'node.json')}#/Node" is circular and points to the original document, which has not been converted`,
            );
            assert.deepEqual(serialized.definitions.Node.properties.next, {
              $ref: `${path.join(fixtures, 'circular', 'node.json')}#/Node`,
            });
          },
        );

        [false, true].forEach((internal) => {
          specify(
            `should not expand the cycle in a later pass when internal is ${internal}`,
            async function () {
              const result: any = await convertFixture(fixture);
              const first = JSON.stringify(toValue(result.api));
              const again = await dereferenceApiDOM(result.api, {
                parse: { mediaType: target },
                resolve: { baseURI: path.join(fixtures, fixture), internal },
                dereference: { strategyOpts: { 'openapi-2': { internalScope: 'entry' } } },
              });

              assert.strictEqual(JSON.stringify(toValue(again)), first);
            },
          );
        });

        specify('should point a cycle through the entry document at it', async function () {
          const result: any = await convertFixture(path.join('circular', 'back-entry.json'));
          const serialized = JSON.parse(JSON.stringify(toValue(result.api)));

          assert.deepEqual(serialized.definitions.Root.properties.back, {
            $ref: '#/definitions/Root',
          });
        });

        specify('should replace the cycle under circular "replace"', async function () {
          const parseResult = await convertFixture(fixture, {
            dereference: { circular: 'replace', circularReplacer: replaceWithRef },
          });
          const api = toValue(parseResult.api) as any;

          assert.deepEqual(api.definitions.Node.properties.next, {
            $ref: `${path.join(fixtures, 'circular', 'node.json')}#/Node`,
          });
          assert.notInclude(codes(parseResult), 'circular-reference');
        });

        specify('should throw ConvertError under circular "error"', async function () {
          try {
            await convertFixture(fixture, { dereference: { circular: 'error' } });
            assert.fail('should throw ConvertError');
          } catch (error: any) {
            assert.instanceOf(error, ConvertError);
          }
        });
      });

      context('given an external http:// reference', function () {
        specify('should not fetch it with default options', async function () {
          try {
            await convertFixture('http-ref.json');
            assert.fail('should throw ConvertError');
          } catch (error: any) {
            assert.instanceOf(error, ConvertError);
          }
        });
      });

      context('given an already parsed document', function () {
        specify('should convert it with convertApiDOM', async function () {
          const fixture = path.join(fixtures, 'unresolved.json');
          const parsed = await parse(fixture, { parse: { mediaType: target } });
          const parseResult = await convertApiDOM(parsed, {
            resolve: { baseURI: fixture },
            convert: { targetMediaType: target },
          });

          assert.deepEqual((toValue(parseResult.api) as any).definitions.A, {
            type: 'string',
            'x-nullable': true,
          });
        });
      });
    });
  });
});
