import { assert } from 'chai';
import dedent from 'dedent';
import { toValue } from '@swagger-api/apidom-core';
import { parse as parseYaml } from '@swagger-api/apidom-parser-adapter-yaml-1-2';
import {
  OpenApi3_1Element,
  refractorPluginFlattenSchemas,
  isSchemaElement,
  mediaTypes,
} from '@swagger-api/apidom-ns-openapi-3-1';
import { evaluate } from '@swagger-api/apidom-json-pointer/modern';

import { dereferenceApiDOM } from '../../../../src/index.ts';

describe('dereference', function () {
  context('strategies', function () {
    context('openapi-3-1', function () {
      context('given ApiDOM flattened by refractorPluginFlattenSchemas', function () {
        specify('should dereference the generated references', async function () {
          const apiDOM = await parseYaml(dedent`
            openapi: 3.1.0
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
          const flattened = OpenApi3_1Element.refract(apiDOM.result, {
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
      });
    });
  });
});
