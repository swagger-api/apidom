import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assert } from 'chai';
import { toValue } from '@swagger-api/apidom-core';
import { evaluate } from '@swagger-api/apidom-json-pointer/modern';
import {
  refractorPluginFlattenSchemas,
  isReferenceElement,
} from '@swagger-api/apidom-ns-openapi-3-0';

import { flatten, flattenApiDOM, parse, FlattenError } from '../../../../src/index.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const entryFilePath = path.join(__dirname, 'fixtures', 'entry.yaml');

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

      context('given circular external references', function () {
        const circularEntry = path.join(__dirname, 'fixtures', 'circular', 'entry.yaml');
        const schemaOf = (response: any) => response.content['application/json'].schema;
        const schemasOf = (api: any) => api.components.schemas;
        const nameOf = ($ref: string) => $ref.slice('#/components/schemas/'.length);

        (['ignore', 'replace'] as const).forEach((circular) => {
          specify(
            `should end cycles in references to the extracted schemas (${circular})`,
            async function () {
              const parseResult = await flatten(circularEntry, { dereference: { circular } });
              // serializable: no cyclic structure and no RefElement left
              const api = JSON.parse(JSON.stringify(toValue(parseResult.api)));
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
            },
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
