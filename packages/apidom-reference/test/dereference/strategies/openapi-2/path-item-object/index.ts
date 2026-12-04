import path from 'node:path';
import { assert } from 'chai';
import { toValue } from '@swagger-api/apidom-core';
import { mediaTypes } from '@swagger-api/apidom-ns-openapi-2';
import { fileURLToPath } from 'node:url';

import { loadJsonFile } from '../../../../helpers.ts';
import { dereference } from '../../../../../src/index.ts';
import DereferenceError from '../../../../../src/errors/DereferenceError.ts';
import MaximumDereferenceDepthError from '../../../../../src/errors/MaximumDereferenceDepthError.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const entryFixturePath = path.join(__dirname, 'fixtures');

describe('dereference', function () {
  context('strategies', function () {
    context('openapi-2', function () {
      context('Path Item Object', function () {
        context('given Path Item Object $ref field', function () {
          context('given $ref field pointing internally only', function () {
            const fixturePath = path.join(entryFixturePath, 'internal-only');

            specify('should dereference', async function () {
              const entryFilePath = path.join(fixturePath, 'entry.json');
              const actual = await dereference(entryFilePath, {
                parse: { mediaType: mediaTypes.latest('json') },
              });
              const expected = loadJsonFile(path.join(fixturePath, 'dereferenced.json'));

              assert.deepEqual(toValue(actual), expected);
            });
          });

          context('given $ref field pointing externally only', function () {
            const fixturePath = path.join(entryFixturePath, 'external-only');

            specify('should dereference', async function () {
              const entryFilePath = path.join(fixturePath, 'entry.json');
              const actual = await dereference(entryFilePath, {
                parse: { mediaType: mediaTypes.latest('json') },
              });
              const expected = loadJsonFile(path.join(fixturePath, 'dereferenced.json'));

              assert.deepEqual(toValue(actual), expected);
            });
          });

          context('given $ref field pointing internally and externally', function () {
            const fixturePath = path.join(entryFixturePath, 'internal-external');

            specify('should dereference', async function () {
              const entryFilePath = path.join(fixturePath, 'entry.json');
              const actual = await dereference(entryFilePath, {
                parse: { mediaType: mediaTypes.latest('json') },
              });
              const expected = loadJsonFile(path.join(fixturePath, 'dereferenced.json'));

              assert.deepEqual(toValue(actual), expected);
            });
          });

          context('given $ref field + additional fields', function () {
            const fixturePath = path.join(entryFixturePath, 'additional-fields');

            specify('should dereference', async function () {
              const entryFilePath = path.join(fixturePath, 'entry.json');
              const actual = await dereference(entryFilePath, {
                parse: { mediaType: mediaTypes.latest('json') },
              });
              const expected = loadJsonFile(path.join(fixturePath, 'dereferenced.json'));

              assert.deepEqual(toValue(actual), expected);
            });
          });

          context('given external resolution disabled', function () {
            const fixturePath = path.join(entryFixturePath, 'ignore-external');

            specify('should not dereference', async function () {
              const entryFilePath = path.join(fixturePath, 'entry.json');
              const actual = await dereference(entryFilePath, {
                parse: { mediaType: mediaTypes.latest('json') },
                resolve: { external: false },
              });
              const expected = loadJsonFile(path.join(fixturePath, 'dereferenced.json'));

              assert.deepEqual(toValue(actual), expected);
            });
          });

          context('given $ref field pointing to internal indirection', function () {
            const fixturePath = path.join(entryFixturePath, 'internal-indirections');

            specify('should dereference', async function () {
              const entryFilePath = path.join(fixturePath, 'entry.json');
              const actual = await dereference(entryFilePath, {
                parse: { mediaType: mediaTypes.latest('json') },
              });
              const expected = loadJsonFile(path.join(fixturePath, 'dereferenced.json'));

              assert.deepEqual(toValue(actual), expected);
            });
          });

          context('given $ref field pointing to external indirections', function () {
            const fixturePath = path.join(entryFixturePath, 'external-indirections');

            specify('should dereference', async function () {
              const entryFilePath = path.join(fixturePath, 'entry.json');
              const actual = await dereference(entryFilePath, {
                parse: { mediaType: mediaTypes.latest('json') },
              });
              const expected = loadJsonFile(path.join(fixturePath, 'dereferenced.json'));

              assert.deepEqual(toValue(actual), expected);
            });
          });

          context('given $ref field with invalid JSON Pointer', function () {
            const fixturePath = path.join(entryFixturePath, 'invalid-pointer');

            specify('should throw error', async function () {
              const entryFilePath = path.join(fixturePath, 'entry.json');

              try {
                await dereference(entryFilePath, {
                  parse: { mediaType: mediaTypes.latest('json') },
                });
                assert.fail('should throw DereferenceError');
              } catch (e) {
                assert.instanceOf(e, DereferenceError);
              }
            });
          });

          context('given $ref field and maxDepth of dereference', function () {
            const fixturePath = path.join(entryFixturePath, 'max-depth');

            specify('should throw error', async function () {
              const entryFilePath = path.join(fixturePath, 'entry.json');

              try {
                await dereference(entryFilePath, {
                  parse: { mediaType: mediaTypes.latest('json') },
                  dereference: { maxDepth: 1 },
                });
                assert.fail('should throw MaximumDereferenceDepthError');
              } catch (error: any) {
                assert.instanceOf(error, DereferenceError);
                // @ts-ignore
                assert.instanceOf(error.cause.cause, MaximumDereferenceDepthError);
                // @ts-ignore
                assert.match(error.cause.cause.message, /fixtures\/max-depth\/ex1.json"$/);
              }
            });
          });

          context('given $ref field with unresolvable JSON Pointer', function () {
            const fixturePath = path.join(entryFixturePath, 'unresolvable-path-item');

            specify('should throw error', async function () {
              const entryFilePath = path.join(fixturePath, 'entry.json');

              try {
                await dereference(entryFilePath, {
                  parse: { mediaType: mediaTypes.latest('json') },
                });
                assert.fail('should throw DereferenceError');
              } catch (e) {
                assert.instanceOf(e, DereferenceError);
              }
            });
          });

          context('given $ref field with direct circular internal reference', function () {
            const fixturePath = path.join(entryFixturePath, 'direct-internal-circular');

            specify('should dereference', async function () {
              const entryFilePath = path.join(fixturePath, 'entry.json');
              const actual = await dereference(entryFilePath, {
                parse: { mediaType: mediaTypes.latest('json') },
              });
              const expected = loadJsonFile(path.join(fixturePath, 'dereferenced.json'));

              assert.deepEqual(toValue(actual), expected);
            });
          });

          context('given $ref field with direct circular inte reference to itself', function () {
            const fixturePath = path.join(entryFixturePath, 'direct-self-circular');

            specify('should throw error', async function () {
              const entryFilePath = path.join(fixturePath, 'entry.json');

              try {
                await dereference(entryFilePath, {
                  parse: { mediaType: mediaTypes.latest('json') },
                });
                assert.fail('should throw DereferenceError');
              } catch (e) {
                assert.instanceOf(e, DereferenceError);
              }
            });
          });

          context('given $ref field with indirect circular internal reference', function () {
            const fixturePath = path.join(entryFixturePath, 'indirect-internal-circular');

            specify('should dereference', async function () {
              const entryFilePath = path.join(fixturePath, 'entry.json');
              const actual = await dereference(entryFilePath, {
                parse: { mediaType: mediaTypes.latest('json') },
              });
              const expected = loadJsonFile(path.join(fixturePath, 'dereferenced.json'));

              assert.deepEqual(toValue(actual), expected);
            });
          });

          context('given $ref field with direct circular external reference', function () {
            const fixturePath = path.join(entryFixturePath, 'direct-external-circular');

            specify('should dereference', async function () {
              const entryFilePath = path.join(fixturePath, 'entry.json');
              const actual = await dereference(entryFilePath, {
                parse: { mediaType: mediaTypes.latest('json') },
              });
              const expected = loadJsonFile(path.join(fixturePath, 'dereferenced.json'));

              assert.deepEqual(toValue(actual), expected);
            });
          });

          context('given $ref field with indirect circular external reference', function () {
            const fixturePath = path.join(entryFixturePath, 'indirect-external-circular');

            specify('should dereference', async function () {
              const entryFilePath = path.join(fixturePath, 'entry.json');
              const actual = await dereference(entryFilePath, {
                parse: { mediaType: mediaTypes.latest('json') },
              });
              const expected = loadJsonFile(path.join(fixturePath, 'dereferenced.json'));

              assert.deepEqual(toValue(actual), expected);
            });
          });
        });
        context('given an external Path Item referring back into the entry document', function () {
          context('and internalScope entry with resolve.internal false', function () {
            specify('should keep the back reference unresolved', async function () {
              const fixturePath = path.join(
                entryFixturePath,
                'internal-scope-entry-back-reference',
              );
              const actual = await dereference(path.join(fixturePath, 'entry.json'), {
                parse: { mediaType: mediaTypes.latest('json') },
                resolve: { internal: false },
                dereference: { strategyOpts: { 'openapi-2': { internalScope: 'entry' } } },
              });
              const expected = loadJsonFile(path.join(fixturePath, 'dereferenced.json'));

              assert.deepEqual(toValue(actual), expected);
            });

            specify('should keep a back reference reached through an alias', async function () {
              const fixturePath = path.join(
                entryFixturePath,
                'internal-scope-entry-alias-back-reference',
              );
              const actual = await dereference(path.join(fixturePath, 'entry.json'), {
                parse: { mediaType: mediaTypes.latest('json') },
                resolve: { internal: false },
                dereference: { strategyOpts: { 'openapi-2': { internalScope: 'entry' } } },
              });
              const [api] = toValue(actual) as any[];

              assert.deepEqual(api.paths['/pets'].get.responses['200'].schema, {
                $ref: '../entry.json#/definitions/Error',
              });
            });

            specify(
              'should resolve the references inside an entry fragment reached through two documents',
              async function () {
                const fixturePath = path.join(
                  entryFixturePath,
                  'internal-scope-entry-two-hop-back-reference',
                );
                const actual = await dereference(path.join(fixturePath, 'entry.json'), {
                  parse: { mediaType: mediaTypes.latest('json') },
                  dereference: { strategyOpts: { 'openapi-2': { internalScope: 'entry' } } },
                });
                const [api] = toValue(actual) as any[];
                const operation = api.paths['/pets'].get;

                assert.deepEqual(operation.responses['200'].schema, { type: 'string' });
                assert.deepEqual(operation.parameters[0].schema.properties.name, {
                  type: 'string',
                });
              },
            );

            specify(
              'should keep the origin of a back reference reached through two documents',
              async function () {
                const fixturePath = path.join(entryFixturePath, 'internal-scope-entry-two-hop');
                const actual: any = await dereference(path.join(fixturePath, 'entry.json'), {
                  parse: { mediaType: mediaTypes.latest('json') },
                  resolve: { internal: false },
                  dereference: { strategyOpts: { 'openapi-2': { internalScope: 'entry' } } },
                });
                const origin = path.join(fixturePath, 'b', 'deep', 'b.json');
                const pet = actual.api.get('definitions').get('Pet');
                const pets = actual.api.get('paths').get('/pets');

                assert.strictEqual(toValue(pet.get('$ref')), '../../entry.json#/definitions/Error');
                assert.strictEqual(toValue(pet.meta.get('ref-origin')), origin);
                assert.strictEqual(toValue(pets.get('$ref')), '../../entry.json#/paths/~1owners');
                assert.strictEqual(toValue(pets.meta.get('ref-origin')), origin);
              },
            );

            specify(
              'should record the document of a back reference inside a Path Item reached through two documents',
              async function () {
                const fixturePath = path.join(entryFixturePath, 'internal-scope-entry-two-hop');
                const actual: any = await dereference(path.join(fixturePath, 'entry.json'), {
                  parse: { mediaType: mediaTypes.latest('json') },
                  resolve: { internal: false },
                  dereference: { strategyOpts: { 'openapi-2': { internalScope: 'entry' } } },
                });
                const schema = actual.api
                  .get('paths')
                  .get('/deep')
                  .get('get')
                  .get('responses')
                  .get('200')
                  .get('schema');

                assert.strictEqual(
                  toValue(schema.get('$ref')),
                  '../../entry.json#/definitions/Error',
                );
                assert.strictEqual(
                  toValue(schema.meta.get('ref-origin')),
                  path.join(fixturePath, 'b', 'deep', 'b.json'),
                );
              },
            );

            specify('should keep a Path Item back reference', async function () {
              const fixturePath = path.join(
                entryFixturePath,
                'internal-scope-entry-path-back-reference',
              );
              const actual = await dereference(path.join(fixturePath, 'entry.json'), {
                parse: { mediaType: mediaTypes.latest('json') },
                resolve: { internal: false },
                dereference: { strategyOpts: { 'openapi-2': { internalScope: 'entry' } } },
              });
              const [api] = toValue(actual) as any[];

              assert.deepEqual(api.paths['/pets'], {
                $ref: '../entry.json#/paths/~1other',
                summary: 'pets',
              });
            });
          });

          context('and internalScope entry with resolve.internal true', function () {
            specify(
              'should resolve the references of the entry Path Item in the entry',
              async function () {
                const fixturePath = path.join(
                  entryFixturePath,
                  'internal-scope-entry-resolved-back-reference',
                );
                const actual = await dereference(path.join(fixturePath, 'entry.json'), {
                  parse: { mediaType: mediaTypes.latest('json') },
                  dereference: { strategyOpts: { 'openapi-2': { internalScope: 'entry' } } },
                });
                const [api] = toValue(actual) as any[];
                const parameter = { name: 'entry', in: 'query', type: 'string' };

                assert.deepEqual(api.paths['/a'].get.parameters, [parameter]);
                assert.deepEqual(api.paths['/b'].get.parameters, [parameter]);
              },
            );
          });
        });
      });
    });
  });
});
