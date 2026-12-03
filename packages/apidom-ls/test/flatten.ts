import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { assert } from 'chai';

import getLanguageService from '../src/apidom-language-service.ts';
import {
  type FlattenContext,
  Format,
  type LanguageServiceContext,
} from '../src/apidom-language-types.ts';
import { metadata } from './metadata.ts';
import { logLevel, logPerformance } from './test-utils.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const baseURI = path.join(__dirname, 'fixtures', 'flatten', 'root.json');

const info = { title: 'Flatten', version: '1.0.0' };

const inlineSchema = { type: 'object', properties: { id: { type: 'integer' } } };

const definition = {
  openapi: '3.0.3',
  info,
  paths: {
    '/pets': {
      get: {
        responses: {
          200: {
            description: 'ok',
            content: { 'application/json': { schema: inlineSchema } },
          },
        },
      },
    },
  },
  components: {
    schemas: {
      Ext: { $ref: './external.json#/Pet' },
      Owner: {
        type: 'object',
        properties: { address: { type: 'object', properties: { city: { type: 'string' } } } },
      },
    },
  },
};

describe('apidom-ls-flatten', function () {
  const context: LanguageServiceContext = {
    metadata: metadata(),
    performanceLogs: logPerformance,
    logLevel,
  };

  const languageService = getLanguageService(context);

  const flatten = async (text: string, flattenContext: FlattenContext = {}) => {
    const doc = TextDocument.create('foo://bar/flatten.json', 'json', 0, text);

    return languageService.doFlatten(doc, { format: Format.JSON, baseURI, ...flattenContext });
  };

  after(function () {
    languageService.terminate();
  });

  it('extracts inline schemas to components and inlines external references', async function () {
    const flattened = JSON.parse(await flatten(JSON.stringify(definition)));

    assert.deepEqual(flattened, {
      openapi: '3.0.3',
      info,
      paths: {
        '/pets': {
          get: {
            responses: {
              200: {
                description: 'ok',
                content: {
                  'application/json': {
                    schema: { $ref: '#/components/schemas/inline_response_200' },
                  },
                },
              },
            },
          },
        },
      },
      components: {
        schemas: {
          Ext: {
            type: 'object',
            title: 'Pet',
            properties: { name: { type: 'string' } },
          },
          Owner: {
            type: 'object',
            properties: { address: { $ref: '#/components/schemas/Owner_address' } },
          },
          inline_response_200: inlineSchema,
          Owner_address: { type: 'object', properties: { city: { type: 'string' } } },
        },
      },
    });
  });

  it('flattens an OpenAPI 2.0 definition into definitions', async function () {
    const flattened = JSON.parse(
      await flatten(
        JSON.stringify({
          swagger: '2.0',
          info,
          paths: {
            '/pets': {
              get: { responses: { 200: { description: 'ok', schema: inlineSchema } } },
            },
          },
        }),
      ),
    );

    assert.deepEqual(flattened, {
      swagger: '2.0',
      info,
      paths: {
        '/pets': {
          get: {
            responses: {
              200: { description: 'ok', schema: { $ref: '#/definitions/inline_response_200' } },
            },
          },
        },
      },
      definitions: { inline_response_200: inlineSchema },
    });
  });

  it('returns YAML for a YAML document', async function () {
    const yaml = `openapi: 3.0.3
info:
  title: Flatten
  version: 1.0.0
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
`;
    const flattened = await flatten(yaml, { format: undefined });

    assert.include(flattened, '"$ref": "#/components/schemas/inline_response_200"');
    assert.notInclude(flattened, '{');
  });

  it('shares a definition between identical schemas unless skipMatches is set', async function () {
    const twoResponses = JSON.stringify({
      openapi: '3.0.3',
      info,
      paths: {
        '/a': {
          get: {
            responses: {
              200: { description: 'ok', content: { 'application/json': { schema: inlineSchema } } },
            },
          },
        },
        '/b': {
          get: {
            responses: {
              200: { description: 'ok', content: { 'application/json': { schema: inlineSchema } } },
            },
          },
        },
      },
    });

    const shared = JSON.parse(await flatten(twoResponses));
    const separate = JSON.parse(await flatten(twoResponses, { skipMatches: true }));

    assert.deepEqual(Object.keys(shared.components.schemas), ['inline_response_200']);
    assert.deepEqual(Object.keys(separate.components.schemas), [
      'inline_response_200',
      'inline_response_200_1',
    ]);
  });

  it('extracts members of composed schemas only with flattenComposedSchemas', async function () {
    const composed = JSON.stringify({
      openapi: '3.0.3',
      info,
      paths: {},
      components: {
        schemas: {
          Pet: { allOf: [{ type: 'object', properties: { name: { type: 'string' } } }] },
        },
      },
    });

    const untouched = JSON.parse(await flatten(composed));
    const flattened = JSON.parse(await flatten(composed, { flattenComposedSchemas: true }));

    assert.deepEqual(Object.keys(untouched.components.schemas), ['Pet']);
    assert.isAbove(Object.keys(flattened.components.schemas).length, 1);
    assert.property(flattened.components.schemas.Pet.allOf[0], '$ref');
  });

  it('uses the flattenContext of the language service settings by default', async function () {
    const service = getLanguageService({
      ...context,
      flattenContext: { format: Format.JSON, baseURI },
    });
    const doc = TextDocument.create(
      'foo://bar/flatten.json',
      'json',
      0,
      JSON.stringify(definition),
    );

    const flattened = JSON.parse(await service.doFlatten(doc));
    service.terminate();

    assert.property(flattened.components.schemas, 'inline_response_200');
  });

  it('returns an empty string when no API document is parsed', async function () {
    assert.strictEqual(await flatten('{"foo": "bar"}'), '');
  });
});
