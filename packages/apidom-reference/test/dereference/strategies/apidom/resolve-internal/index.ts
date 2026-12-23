import { assert } from 'chai';
import { ArrayElement, Namespace, ObjectElement, RefElement } from '@swagger-api/apidom-core';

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
      });
    });
  });
});
