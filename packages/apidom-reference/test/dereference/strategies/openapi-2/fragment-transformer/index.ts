import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assert } from 'chai';
import {
  Element,
  ObjectElement,
  cloneDeep,
  isObjectElement,
  toValue,
} from '@swagger-api/apidom-core';
import { JSONReferenceElement, mediaTypes } from '@swagger-api/apidom-ns-openapi-2';

import { dereference } from '../../../../../src/index.ts';
import DereferenceError from '../../../../../src/errors/DereferenceError.ts';
import type {
  FragmentTransformer,
  FragmentTransformerInput,
} from '../../../../../src/dereference/strategies/openapi-2/index.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootFixturePath = path.join(__dirname, 'fixtures');
const fileAndFragment = (uri: string) => uri.slice(uri.lastIndexOf('/ex.json') + 1);

const markingTransformer =
  (calls: FragmentTransformerInput[]): FragmentTransformer =>
  (input) => {
    calls.push(input);
    const transformed = cloneDeep(input.fragment) as Element;
    if (isObjectElement(transformed)) {
      (transformed as ObjectElement).set('x-transformed', input.referencedElementType);
    }
    return transformed;
  };

describe('dereference', function () {
  context('strategies', function () {
    context('openapi-2', function () {
      context('fragmentTransformer', function () {
        context('given external Schema, Parameter and Path Item references', function () {
          const fixturePath = path.join(rootFixturePath, 'basic');
          const entryFilePath = path.join(fixturePath, 'entry.json');

          specify('should transform every referenced fragment', async function () {
            const calls: FragmentTransformerInput[] = [];
            const actual = await dereference(entryFilePath, {
              parse: { mediaType: mediaTypes.latest('json') },
              dereference: {
                strategyOpts: { 'openapi-2': { fragmentTransformer: markingTransformer(calls) } },
              },
            });
            const [api] = toValue(actual) as any[];

            assert.strictEqual(api.definitions.Pet['x-transformed'], 'schema');
            assert.strictEqual(api.definitions.Pet.properties.tag['x-transformed'], 'schema');
            assert.strictEqual(api.paths['/pets']['x-transformed'], 'pathItem');
            assert.strictEqual(api.paths['/items'].get.parameters[0]['x-transformed'], 'parameter');
            assert.deepEqual(api.paths['/pets'].get.responses['200'], { description: 'ok' });
          });

          specify(
            'should pass fragment, containing document, URI and element type',
            async function () {
              const calls: FragmentTransformerInput[] = [];
              await dereference(entryFilePath, {
                parse: { mediaType: mediaTypes.latest('json') },
                dereference: {
                  strategyOpts: {
                    'openapi-2': { fragmentTransformer: markingTransformer(calls) },
                  },
                },
              });
              const byUri = Object.fromEntries(
                calls.map((call) => [fileAndFragment(call.uri), call]),
              );

              assert.hasAllKeys(byUri, [
                'ex.json#/Pet',
                'ex.json#/Tag',
                'ex.json#/PetsPath',
                'ex.json#/Limit',
              ]);
              assert.strictEqual(byUri['ex.json#/Limit'].referencedElementType, 'parameter');
              assert.strictEqual(byUri['ex.json#/Pet'].referencedElementType, 'schema');
              assert.strictEqual(byUri['ex.json#/Tag'].referencedElementType, 'schema');
              assert.strictEqual(byUri['ex.json#/PetsPath'].referencedElementType, 'pathItem');
              assert.deepEqual(toValue(byUri['ex.json#/Tag'].fragment), { type: 'string' });
              assert.hasAllKeys(toValue(byUri['ex.json#/Tag'].document), [
                'Pet',
                'Tag',
                'PetsPath',
                'Limit',
              ]);
            },
          );
        });

        context('given references into a subdirectory', function () {
          const fixturePath = path.join(rootFixturePath, 'subdirectory');
          const entryFilePath = path.join(fixturePath, 'entry.json');

          specify('should pass the resolved URI of each reference', async function () {
            const calls: FragmentTransformerInput[] = [];
            await dereference(entryFilePath, {
              parse: { mediaType: mediaTypes.latest('json') },
              dereference: {
                strategyOpts: { 'openapi-2': { fragmentTransformer: markingTransformer(calls) } },
              },
            });
            const ex = path.join(fixturePath, 'nested', 'ex.json');

            assert.sameMembers(
              calls.map((call) => call.uri),
              [
                `${ex}#/Pet`,
                `${ex}#/Tag`,
                `${ex}#/PetsPath`,
                path.join(fixturePath, 'nested', 'whole.json'),
              ],
            );
          });
        });

        context('given a circular external reference', function () {
          const fixturePath = path.join(rootFixturePath, 'circular');
          const entryFilePath = path.join(fixturePath, 'entry.json');

          specify('should transform the fragment once', async function () {
            const calls: FragmentTransformerInput[] = [];
            await dereference(entryFilePath, {
              parse: { mediaType: mediaTypes.latest('json') },
              dereference: {
                strategyOpts: { 'openapi-2': { fragmentTransformer: markingTransformer(calls) } },
              },
            });

            assert.lengthOf(calls, 1);
            assert.strictEqual(fileAndFragment(calls[0].uri), 'ex.json#/Node');
          });
        });

        context('given an internal reference whose fragment is transformed', function () {
          const entryFilePath = path.join(rootFixturePath, 'internal', 'entry.json');

          specify(
            'should resolve the references inside the transformed fragment',
            async function () {
              const actual = await dereference(entryFilePath, {
                parse: { mediaType: mediaTypes.latest('json') },
                dereference: {
                  strategyOpts: { 'openapi-2': { fragmentTransformer: markingTransformer([]) } },
                },
              });
              const [api] = toValue(actual) as any[];

              assert.deepEqual(api.definitions.A.properties.c, {
                type: 'string',
                'x-transformed': 'schema',
              });
            },
          );
        });

        context('given internal references to a fragment that gets replaced', function () {
          const entryFilePath = path.join(rootFixturePath, 'internal-chain', 'entry.json');

          specify('should transform each referenced fragment once', async function () {
            const calls: FragmentTransformerInput[] = [];
            await dereference(entryFilePath, {
              parse: { mediaType: mediaTypes.latest('json') },
              dereference: {
                strategyOpts: { 'openapi-2': { fragmentTransformer: markingTransformer(calls) } },
              },
            });
            const fragments = calls.map(({ uri }) => uri.slice(uri.indexOf('#')));

            assert.lengthOf(
              fragments.filter((fragment) => fragment === '#/definitions/B'),
              1,
            );
          });
        });

        context('given two spellings of a reference to the same fragment', function () {
          specify('should keep the result of each transformation', async function () {
            const entryFilePath = path.join(rootFixturePath, 'uri-spellings', 'entry.json');
            const recordURI: FragmentTransformer = ({ fragment, uri }) => {
              const copy = cloneDeep(fragment) as ObjectElement;
              copy.set('x-uri', uri.slice(uri.lastIndexOf('/') + 1));
              return copy;
            };
            const actual = await dereference(entryFilePath, {
              parse: { mediaType: mediaTypes.latest('json') },
              dereference: { strategyOpts: { 'openapi-2': { fragmentTransformer: recordURI } } },
            });
            const [api] = toValue(actual) as any[];

            assert.strictEqual(api.definitions.A['x-uri'], 'ext.json');
            assert.strictEqual(api.definitions.B['x-uri'], 'ext.json#');
          });
        });

        context(
          'given internalScope entry and a copy of a fragment holding a skipped reference',
          function () {
            const fixturePath = path.join(rootFixturePath, 'internal-scope-entry-copy');
            const entryFilePath = path.join(fixturePath, 'entry.json');
            const bFilePath = path.join(fixturePath, 'deep', 'nested', 'b.json');
            const copyInner =
              (replace$ref?: string): FragmentTransformer =>
              ({ fragment, uri }) => {
                if (!uri.endsWith('#/definitions/Outer/properties/inner')) return fragment;
                const copy = cloneDeep(fragment) as ObjectElement;
                if (replace$ref !== undefined) {
                  const properties = copy.get('properties') as ObjectElement;
                  const reference = new JSONReferenceElement({ $ref: replace$ref });
                  reference.setMetaProperty('referenced-element', 'schema');
                  properties.set('back', reference);
                }
                return copy;
              };

            specify('should leave the copied reference unresolved', async function () {
              const actual = await dereference(entryFilePath, {
                parse: { mediaType: mediaTypes.latest('json') },
                resolve: { internal: false },
                dereference: {
                  strategyOpts: {
                    'openapi-2': { internalScope: 'entry', fragmentTransformer: copyInner() },
                  },
                },
              });
              const definitions = (actual.get(0) as ObjectElement).get(
                'definitions',
              ) as ObjectElement;
              const back = (
                (definitions.get('B') as ObjectElement).get('properties') as ObjectElement
              ).get('back');

              assert.deepEqual(toValue(back), { $ref: '../../entry.json#/definitions/C' });
              assert.strictEqual(toValue(back.meta.get('ref-origin')), bFilePath);
            });

            specify(
              'should leave a copy of the skipped reference itself unresolved',
              async function () {
                const copyBack: FragmentTransformer = ({ fragment, uri }) =>
                  uri.endsWith('#/definitions/Outer/properties/inner/properties/back')
                    ? cloneDeep(fragment)
                    : fragment;
                const actual = await dereference(entryFilePath, {
                  parse: { mediaType: mediaTypes.latest('json') },
                  resolve: { internal: false },
                  dereference: {
                    strategyOpts: {
                      'openapi-2': { internalScope: 'entry', fragmentTransformer: copyBack },
                    },
                  },
                });
                const definitions = (actual.get(0) as ObjectElement).get(
                  'definitions',
                ) as ObjectElement;
                const back = definitions.get('D');

                assert.deepEqual(toValue(back), { $ref: '../../entry.json#/definitions/C' });
                assert.strictEqual(toValue(back.meta.get('ref-origin')), bFilePath);
              },
            );

            specify(
              'should leave copied references unresolved in a generic copy',
              async function () {
                // a generic copy, refracted again by the dereference, which keeps the metadata
                const genericCopy =
                  (...suffixes: string[]): FragmentTransformer =>
                  ({ fragment, uri }) => {
                    if (!suffixes.some((suffix) => uri.endsWith(suffix))) return fragment;
                    const copy = cloneDeep(fragment);
                    return new ObjectElement(copy.content as any, copy.meta);
                  };
                const actual = await dereference(entryFilePath, {
                  parse: { mediaType: mediaTypes.latest('json') },
                  resolve: { internal: false },
                  dereference: {
                    strategyOpts: {
                      'openapi-2': {
                        internalScope: 'entry',
                        fragmentTransformer: genericCopy(
                          '#/definitions/Outer/properties/inner',
                          '#/definitions/Outer/properties/inner/properties/back',
                        ),
                      },
                    },
                  },
                });
                const definitions = (actual.get(0) as ObjectElement).get(
                  'definitions',
                ) as ObjectElement;
                const copiedBack = (
                  (definitions.get('B') as ObjectElement).get('properties') as ObjectElement
                ).get('back');
                const copiedRoot = definitions.get('D');

                assert.deepEqual(toValue(copiedBack), { $ref: '../../entry.json#/definitions/C' });
                assert.strictEqual(toValue(copiedBack.meta.get('ref-origin')), bFilePath);
                assert.deepEqual(toValue(copiedRoot), { $ref: '../../entry.json#/definitions/C' });
                assert.strictEqual(toValue(copiedRoot.meta.get('ref-origin')), bFilePath);
              },
            );

            specify('should resolve a reference the transformer replaced', async function () {
              const actual = await dereference(entryFilePath, {
                parse: { mediaType: mediaTypes.latest('json') },
                resolve: { internal: false },
                dereference: {
                  strategyOpts: {
                    'openapi-2': {
                      internalScope: 'entry',
                      fragmentTransformer: copyInner(
                        'deep/nested/b.json#/definitions/X/properties/back',
                      ),
                    },
                  },
                },
              });
              const definitions = (actual.get(0) as ObjectElement).get(
                'definitions',
              ) as ObjectElement;
              const back = (
                (definitions.get('B') as ObjectElement).get('properties') as ObjectElement
              ).get('back');

              // resolved to the reference written in b.json, which stays unresolved
              assert.deepEqual(toValue(back), { $ref: '../../entry.json#/definitions/C' });
              assert.strictEqual(toValue(back.meta.get('ref-origin')), bFilePath);
            });
          },
        );

        context('given fragmentTransformer throws', function () {
          const fixturePath = path.join(rootFixturePath, 'basic');
          const entryFilePath = path.join(fixturePath, 'entry.json');

          specify('should throw DereferenceError', async function () {
            try {
              await dereference(entryFilePath, {
                parse: { mediaType: mediaTypes.latest('json') },
                dereference: {
                  strategyOpts: {
                    'openapi-2': {
                      fragmentTransformer: () => {
                        throw new Error('transform failed');
                      },
                    },
                  },
                },
              });
              assert.fail('should throw DereferenceError');
            } catch (error: any) {
              assert.instanceOf(error, DereferenceError);
            }
          });
        });
      });
    });
  });
});
