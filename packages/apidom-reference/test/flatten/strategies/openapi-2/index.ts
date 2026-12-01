import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assert } from 'chai';
import { toValue } from '@swagger-api/apidom-core';
import { evaluate } from '@swagger-api/apidom-json-pointer/modern';
import { isJSONReferenceElement } from '@swagger-api/apidom-ns-openapi-2';

import { flatten, FlattenError } from '../../../../src/index.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const entryFilePath = path.join(__dirname, 'fixtures', 'entry.yaml');

const ref = (name: string) => ({ $ref: `#/definitions/${name}` });

describe('flatten', function () {
  context('strategies', function () {
    context('openapi-2', function () {
      specify('should inline external references, then flatten', async function () {
        const api = toValue((await flatten(entryFilePath)).api);
        const { responses } = api.paths['/pets'].get;

        assert.deepEqual(responses['200'].schema, ref('inline_response_200'));
        assert.deepEqual(responses.default.schema, ref('inline_response_default'));
        assert.deepEqual(api.definitions, {
          Local: { type: 'string' },
          inline_response_200_tag: { type: 'object', properties: { label: { type: 'string' } } },
          inline_response_200: {
            type: 'object',
            properties: { id: { type: 'integer' }, tag: ref('inline_response_200_tag') },
          },
          inline_response_default: {
            type: 'object',
            properties: { message: { type: 'string' } },
          },
        });
      });

      specify('should create semantic references', async function () {
        const parseResult = await flatten(entryFilePath);
        const schema = evaluate(parseResult.api!, '/paths/~1pets/get/responses/200/schema');

        assert.isTrue(isJSONReferenceElement(schema));
      });

      context('given circular external references', function () {
        const circularEntry = path.join(__dirname, 'fixtures', 'circular', 'entry.yaml');
        const schemaOf = (response: any) => response.schema;
        const schemasOf = (api: any) => api.definitions;
        const nameOf = ($ref: string) => $ref.slice('#/definitions/'.length);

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
                $ref: `#/definitions/${node}`,
              });

              const pet = nameOf(schemaOf(api.paths['/pets'].get.responses['200']).$ref);
              const person = nameOf(schemas[pet].properties.owner.$ref);
              assert.deepEqual(schemas[person].properties.pets.items, {
                $ref: `#/definitions/${pet}`,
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
