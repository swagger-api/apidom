import { assert } from 'chai';
import {
  ArrayElement,
  Namespace,
  ObjectElement,
  RefElement,
  toValue,
} from '@swagger-api/apidom-core';

import DereferenceError from '../../../../../src/errors/DereferenceError.ts';
import { baseURI, dereferenceDocuments } from '../../../resolve-internal.ts';

const namespace = new Namespace();
const mediaType = 'application/vnd.apidom';

describe('dereference', function () {
  context('strategies', function () {
    context('apidom', function () {
      context('given resolve.internal is false', function () {
        specify('should resolve RefElements local to an imported document', async function () {
          const actual = await dereferenceDocuments(
            {
              'root.json': namespace.toRefract(
                new ObjectElement({
                  local: new ArrayElement([2], { id: 'local' }),
                  kept: new ArrayElement([new RefElement('local')]),
                  external: new ArrayElement([new RefElement('./ext.json#outer')]),
                }),
              ),
              'ext.json': namespace.toRefract(
                new ObjectElement({
                  outer: new ArrayElement([new RefElement('middle')], { id: 'outer' }),
                  middle: new ArrayElement([new RefElement('local')], { id: 'middle' }),
                  local: new ArrayElement([1], { id: 'local' }),
                }),
              ),
            },
            { mediaType },
          );

          // the RefElement of the entry document is left as it is
          assert.deepEqual(actual, { local: [2], kept: ['local'], external: [1] });
        });

        specify('should point a recursive RefElement at its document', async function () {
          const actual = await dereferenceDocuments(
            {
              'root.json': namespace.toRefract(
                new ObjectElement({
                  external: new ArrayElement([new RefElement('./ext.json#node')]),
                }),
              ),
              'ext.json': namespace.toRefract(
                new ObjectElement({
                  node: new ObjectElement({ next: new RefElement('node') }, { id: 'node' }),
                }),
              ),
            },
            { mediaType },
          );

          assert.deepEqual(actual, { external: [{ next: `${baseURI}ext.json#node` }] });
        });

        const selfPath = (path: string) => {
          const node = new ObjectElement(
            { a: new RefElement('node', undefined, { path }) },
            { id: 'node', description: 'x' },
          );

          return {
            'root.json': namespace.toRefract(
              new ObjectElement({
                external: new ArrayElement([new RefElement('./ext.json#node')]),
              }),
            ),
            'ext.json': namespace.toRefract(new ObjectElement({ node })),
          };
        };

        specify('should resolve a RefElement to its own metadata', async function () {
          const actual = await dereferenceDocuments(selfPath('meta'), {
            mediaType,
            circular: 'error',
          });

          assert.deepEqual(actual, { external: [{ a: { id: 'node', description: 'x' } }] });
        });

        [false, true].forEach((internal) => {
          specify(
            `should insert members referenced within selected content with internal ${internal}`,
            async function () {
              const holder = new ObjectElement();
              holder.content.push(
                new RefElement('./ext.json#outer', undefined, { path: 'content' }) as never,
              );
              const outer = new ObjectElement({}, { id: 'outer' });
              outer.content.push(new RefElement('obj') as never);
              const actual = await dereferenceDocuments(
                {
                  'root.json': namespace.toRefract(new ObjectElement({ holder })),
                  'ext.json': namespace.toRefract(
                    new ObjectElement({
                      obj: new ObjectElement({ x: 1 }, { id: 'obj' }),
                      outer,
                    }),
                  ),
                },
                { mediaType, internal },
              );

              assert.deepEqual(actual, { holder: { x: 1 } });
            },
          );
        });

        ['content', 'meta'].forEach((path) => {
          specify(
            `should pass the target id to circularReplacer for a cycle through ${path}`,
            async function () {
              const ref = () =>
                new ObjectElement({ b: new RefElement('node', undefined, { path }) });
              const node = new ObjectElement({ a: ref() }, { id: 'node', description: ref() });
              const replaced: unknown[] = [];

              await dereferenceDocuments(
                {
                  'root.json': namespace.toRefract(
                    new ObjectElement({
                      external: new ArrayElement([new RefElement('./ext.json#node')]),
                    }),
                  ),
                  'ext.json': namespace.toRefract(new ObjectElement({ node })),
                },
                {
                  mediaType,
                  circular: 'replace',
                  circularReplacer: (refElement) => {
                    replaced.push([toValue(refElement), toValue(refElement.path)]);
                    return refElement;
                  },
                },
              );

              assert.deepEqual(replaced, [['node', path]]);
            },
          );
        });

        specify('should detect a cycle through the content of an element', async function () {
          const actual = await dereferenceDocuments(selfPath('content'), { mediaType });

          assert.include(JSON.stringify(actual), `${baseURI}ext.json#node`);
        });

        const recursive = () => ({
          'root.json': namespace.toRefract(
            new ObjectElement({
              external: new ArrayElement([new RefElement('./ext.json#node')]),
            }),
          ),
          'ext.json': namespace.toRefract(
            new ObjectElement({
              node: new ObjectElement({ next: new RefElement('node') }, { id: 'node' }),
            }),
          ),
        });

        specify('should throw on a recursive RefElement when circular is error', async function () {
          try {
            await dereferenceDocuments(recursive(), { mediaType, circular: 'error' });
            assert.fail('should throw DereferenceError');
          } catch (error: any) {
            assert.instanceOf(error, DereferenceError);
            // @ts-ignore
            assert.strictEqual(error.cause.cause.message, 'Circular reference detected');
          }
        });

        specify(
          'should pass a recursive RefElement to circularReplacer when circular is replace',
          async function () {
            const actual = await dereferenceDocuments(recursive(), {
              mediaType,
              circular: 'replace',
            });

            assert.deepEqual(actual, { external: [{ next: { $ref: `${baseURI}ext.json#node` } }] });
          },
        );

        specify(
          'should point a cycle through nested directories at its document',
          async function () {
            const actual = await dereferenceDocuments(
              {
                'root.json': namespace.toRefract(
                  new ObjectElement({
                    external: new ArrayElement([new RefElement('./nested/c/d.json#d')]),
                  }),
                ),
                'nested/b.json': namespace.toRefract(
                  new ObjectElement({
                    b: new ObjectElement({ d: new RefElement('./c/d.json#d') }, { id: 'b' }),
                  }),
                ),
                'nested/c/d.json': namespace.toRefract(
                  new ObjectElement({
                    d: new ObjectElement({ b: new RefElement('../b.json#b') }, { id: 'd' }),
                  }),
                ),
              },
              { mediaType },
            );

            assert.deepEqual(actual, {
              external: [{ b: { d: `${baseURI}nested/c/d.json#d` } }],
            });
          },
        );
      });
    });
  });
});
