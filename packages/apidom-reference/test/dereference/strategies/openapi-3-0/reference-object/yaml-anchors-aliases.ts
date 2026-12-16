import path from 'node:path';
import { assert } from 'chai';
import { Element, toValue, traverse, isRefElement } from '@swagger-api/apidom-core';
import {
  isResponseElement,
  isSchemaElement,
  mediaTypes,
  OpenApi3_0Element,
} from '@swagger-api/apidom-ns-openapi-3-0';
import { fileURLToPath } from 'node:url';

import { loadJsonFile } from '../../../../helpers.ts';
import { dereference } from '../../../../../src/index.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturePath = path.join(__dirname, 'fixtures', 'yaml-anchors-aliases');

const at = (element: Element | undefined, ...keys: (string | number)[]): Element | undefined =>
  // @ts-ignore
  keys.reduce((acc, key) => acc?.get(key), element);

describe('dereference', function () {
  context('strategies', function () {
    context('openapi-3-0', function () {
      context('Reference Object', function () {
        context('given YAML aliases next to Reference Objects', function () {
          const entryFilePath = path.join(fixturePath, 'entry.yaml');
          const options = { parse: { mediaType: mediaTypes.latest('yaml') } };

          specify('should dereference both copies of the aliased object', async function () {
            const actual = await dereference(entryFilePath, options);
            const expected = loadJsonFile(path.join(fixturePath, 'dereferenced.json'));

            assert.deepEqual(toValue(actual), expected);
          });

          specify('should refract and dereference both copies', async function () {
            const actual = await dereference(entryFilePath, options);
            const api = actual.api as OpenApi3_0Element;
            const anchored = at(api, 'paths', '/users', 'get', 'responses', '200');
            const aliased = at(api, 'paths', '/users', 'post', 'responses', '201');
            const schemaPath = ['content', 'application/json', 'schema'];

            assert.isTrue(isResponseElement(anchored));
            assert.isTrue(isResponseElement(aliased));
            assert.notStrictEqual(anchored, aliased);
            assert.notStrictEqual(at(anchored, 'content'), at(aliased, 'content'));
            assert.isTrue(isSchemaElement(at(anchored, ...schemaPath)));
            assert.isTrue(isSchemaElement(at(aliased, ...schemaPath)));
          });

          specify(
            'should not share elements beyond the transcluded Reference Objects',
            async function () {
              // dereferencing transcludes the same referenced element at every Reference Object;
              // aliases must not add any sharing on top of that
              const sharedElements = (parseResult: Element): Set<Element> => {
                const seen = new Set<Element>();
                const shared = new Set<Element>();

                traverse((element: Element) => {
                  if (isRefElement(element)) return;
                  if (seen.has(element)) shared.add(element);
                  seen.add(element);
                }, parseResult);

                return shared;
              };
              const transcluded = (parseResult: Element): Set<Element> => {
                const elements = new Set<Element>();
                const user = at(parseResult, 0, 'components', 'schemas', 'User') as Element;
                traverse((element: Element) => elements.add(element), user);
                return elements;
              };
              const withAliases = await dereference(entryFilePath, options);
              const withoutAliases = await dereference(
                path.join(fixturePath, 'entry-without-aliases.yaml'),
                options,
              );
              const sharedWithAliases = sharedElements(withAliases);
              const transcludedWithAliases = transcluded(withAliases);

              assert.strictEqual(sharedWithAliases.size, sharedElements(withoutAliases).size);
              sharedWithAliases.forEach((element) => {
                assert.isTrue(transcludedWithAliases.has(element));
              });
            },
          );
        });
      });
    });
  });
});
