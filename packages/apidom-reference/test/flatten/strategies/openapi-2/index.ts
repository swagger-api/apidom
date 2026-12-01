import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assert } from 'chai';
import { toValue } from '@swagger-api/apidom-core';
import { evaluate } from '@swagger-api/apidom-json-pointer/modern';
import { isJSONReferenceElement } from '@swagger-api/apidom-ns-openapi-2';

import { flatten } from '../../../../src/index.ts';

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
    });
  });
});
