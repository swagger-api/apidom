import { assert } from 'chai';
import dedent from 'dedent';
import { toValue, dispatchRefractorPlugins, ObjectElement } from '@swagger-api/apidom-core';
import { parse as parseYaml } from '@swagger-api/apidom-parser-adapter-yaml-1-2';
import {
  OpenApi3_2Element,
  refractorPluginFlattenSchemas,
  isSchemaElement,
  mediaTypes,
  createToolbox,
  keyMap,
  getNodeType,
} from '@swagger-api/apidom-ns-openapi-3-2';
import { evaluate } from '@swagger-api/apidom-json-pointer/modern';

import { dereferenceApiDOM } from '../../../../src/index.ts';

const resourceYaml = `
  openapi: 3.2.0
  info:
    title: test
    version: '1'
  paths:
    /nodes:
      get:
        responses:
          '200':
            description: ok
            content:
              application/json:
                schema:
                  $id: https://example.com/resource
                  type: object
                  properties:
                    root:
                      type: object
                      properties:
                        child: {}
                    children:
                      type: array
                      items: {}
`;

// the flatten plugin ends cycles inside a schema with an $id in references relative to it
const flattenCyclic = async (makeCycle: (schema: ObjectElement) => void) => {
  const apiDOM = await parseYaml(dedent(resourceYaml));
  const openApiElement = OpenApi3_2Element.refract(apiDOM.result) as OpenApi3_2Element;
  makeCycle(
    evaluate(
      openApiElement,
      '/paths/~1nodes/get/responses/200/content/application~1json/schema',
    ) as ObjectElement,
  );
  dispatchRefractorPlugins(openApiElement, [refractorPluginFlattenSchemas()], {
    toolboxCreator: createToolbox,
    visitorOptions: { keyMap, nodeTypeGetter: getNodeType },
  });
  return dereferenceApiDOM(openApiElement, {
    parse: { mediaType: mediaTypes.latest('json') },
    resolve: { baseURI: 'https://example.org/root.json' },
  });
};

describe('dereference', function () {
  context('strategies', function () {
    context('openapi-3-2', function () {
      context('given ApiDOM flattened by refractorPluginFlattenSchemas', function () {
        specify('should dereference the generated references', async function () {
          const apiDOM = await parseYaml(dedent`
            openapi: 3.2.0
            info:
              title: test
              version: '1'
            paths:
              /pets:
                get:
                  responses:
                    '200':
                      description: ok
                      content:
                        application/json:
                          schema:
                            type: object
                            properties:
                              id:
                                type: integer
          `);
          const flattened = OpenApi3_2Element.refract(apiDOM.result, {
            plugins: [refractorPluginFlattenSchemas()],
          });
          const dereferenced = await dereferenceApiDOM(flattened, {
            parse: { mediaType: mediaTypes.latest('json') },
          });
          const schema = evaluate(
            dereferenced,
            '/paths/~1pets/get/responses/200/content/application~1json/schema',
          );

          assert.isTrue(isSchemaElement(schema));
          assert.deepEqual(toValue(schema), {
            type: 'object',
            properties: { id: { type: 'integer' } },
          });
        });

        specify('should dereference a reference to the resource of an $id', async function () {
          const dereferenced = await flattenCyclic((schema) => {
            schema.get('properties').get('children').set('items', schema);
          });
          const items = evaluate(
            dereferenced,
            '/components/schemas/inline_response_200/properties/children/items',
          ) as ObjectElement;

          assert.isTrue(isSchemaElement(items));
          assert.strictEqual(toValue(items.get('$id')), 'https://example.com/resource');
          assert.isTrue(items.hasKey('properties'));
        });

        specify(
          'should dereference a reference relative to the resource of an $id',
          async function () {
            const dereferenced = await flattenCyclic((schema) => {
              const root = schema.get('properties').get('root') as ObjectElement;
              root.get('properties').set('child', root);
            });
            const child = evaluate(
              dereferenced,
              '/components/schemas/inline_response_200/properties/root/properties/child',
            ) as ObjectElement;

            assert.isTrue(isSchemaElement(child));
            assert.isFalse(child.hasKey('$id'));
            assert.strictEqual(toValue(child.get('type')), 'object');
            assert.isTrue(child.hasKey('properties'));
          },
        );
      });
    });
  });
});
