import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { assert } from 'chai';

import getLanguageService from '../src/apidom-language-service.ts';
import {
  type DerefContext,
  Format,
  type LanguageServiceContext,
} from '../src/apidom-language-types.ts';
import { metadata } from './metadata.ts';
import { logLevel, logPerformance } from './test-utils.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const baseURI = path.join(__dirname, 'fixtures', 'flatten', 'root.json');

const info = { title: 'Flatten', version: '1.0.0' };

const inlineSchema = { type: 'object', properties: { id: { type: 'integer' } } };

const okResponse = (schema: object) => ({
  get: { responses: { 200: { description: 'ok', content: { 'application/json': { schema } } } } },
});

const definition = {
  openapi: '3.0.3',
  info,
  paths: { '/pets': okResponse(inlineSchema) },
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

describe('apidom-ls-deref-flatten', function () {
  const context: LanguageServiceContext = {
    metadata: metadata(),
    performanceLogs: logPerformance,
    logLevel,
  };

  const languageService = getLanguageService(context);

  const deref = async (
    text: string,
    derefContext: DerefContext = {},
    service = languageService,
  ) => {
    const doc = TextDocument.create('foo://bar/flatten.json', 'json', 0, text);

    return service.doDeref(doc, { format: Format.JSON, baseURI, flatten: true, ...derefContext });
  };

  after(function () {
    languageService.terminate();
  });

  describe('given flatten and an OpenAPI 3.0.3 definition', function () {
    it('extracts inline schemas and inlines external references', async function () {
      const flattened = JSON.parse(await deref(JSON.stringify(definition)));

      assert.deepEqual(flattened, {
        openapi: '3.0.3',
        info,
        paths: {
          '/pets': okResponse({ $ref: '#/components/schemas/inline_response_200' }),
        },
        components: {
          schemas: {
            Ext: { type: 'object', title: 'Pet', properties: { name: { type: 'string' } } },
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

    it('keeps dereferencing when flatten is not set', async function () {
      const dereferenced = JSON.parse(await deref(JSON.stringify(definition), { flatten: false }));

      assert.deepEqual(Object.keys(dereferenced.components.schemas), ['Ext', 'Owner']);
    });

    it('shares a definition between identical schemas unless skipMatches is set', async function () {
      const twoResponses = JSON.stringify({
        openapi: '3.0.3',
        info,
        paths: { '/a': okResponse(inlineSchema), '/b': okResponse(inlineSchema) },
      });

      const shared = JSON.parse(await deref(twoResponses));
      const separate = JSON.parse(await deref(twoResponses, { flatten: { skipMatches: true } }));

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

      const untouched = JSON.parse(await deref(composed));
      const flattened = JSON.parse(
        await deref(composed, { flatten: { flattenComposedSchemas: true } }),
      );

      assert.deepEqual(Object.keys(untouched.components.schemas), ['Pet']);
      assert.property(flattened.components.schemas.Pet.allOf[0], '$ref');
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
      const flattened = await deref(yaml, { format: undefined });

      assert.include(flattened, '"$ref": "#/components/schemas/inline_response_200"');
      assert.notInclude(flattened, '{');
    });

    it('flattens after converting JSON Schema keywords', async function () {
      const flattened = JSON.parse(
        await deref(
          JSON.stringify({
            openapi: '3.0.3',
            info,
            paths: {
              '/pets': okResponse({
                type: 'object',
                properties: { name: { type: ['string', 'null'] } },
              }),
            },
          }),
          { convertJSONSchema: true },
        ),
      );

      assert.deepEqual(flattened.components.schemas.inline_response_200, {
        type: 'object',
        properties: { name: { type: 'string', nullable: true } },
      });
    });
  });

  describe('given flatten and an OpenAPI 2.0 definition', function () {
    it('extracts inline schemas into definitions', async function () {
      const flattened = JSON.parse(
        await deref(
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
  });

  describe('given flatten and a document without a flatten strategy', function () {
    it('rejects', async function () {
      let error: Error | undefined;

      try {
        await deref(JSON.stringify({ asyncapi: '2.6.0', info, channels: {} }));
      } catch (e) {
        error = e as Error;
      }

      assert.strictEqual(error?.name, 'UnmatchedFlattenStrategyError');
    });
  });

  describe('given an empty servers array', function () {
    const withEmptyServers = JSON.stringify({ ...definition, servers: [] });

    it('flattens with an explicit baseURI', async function () {
      const flattened = JSON.parse(await deref(withEmptyServers));

      assert.property(flattened.components.schemas, 'inline_response_200');
    });

    it('dereferences with an explicit baseURI', async function () {
      const dereferenced = JSON.parse(await deref(withEmptyServers, { flatten: false }));

      assert.deepEqual(dereferenced.components.schemas.Ext.title, 'Pet');
    });

    it('flattens without an explicit baseURI', async function () {
      const doc = TextDocument.create(
        'foo://bar/flatten.json',
        'json',
        0,
        JSON.stringify({
          openapi: '3.0.3',
          info,
          servers: [],
          paths: { '/pets': okResponse(inlineSchema) },
        }),
      );
      const flattened = JSON.parse(
        await languageService.doDeref(doc, { format: Format.JSON, flatten: true }),
      );

      assert.property(flattened.components.schemas, 'inline_response_200');
    });
  });

  describe('given referenceOptions of the language service', function () {
    const restricted = getLanguageService({
      ...context,
      referenceOptions: { resolve: { resolverOpts: { fileAllowList: [] } } } as any,
    });

    after(function () {
      restricted.terminate();
    });

    it('keeps the file allow list when flattening', async function () {
      let error: Error | undefined;

      try {
        await deref(JSON.stringify(definition), {}, restricted);
      } catch (e) {
        error = e as Error;
      }

      assert.match(error!.message, /Error while flattening file/);
    });

    it('keeps the file allow list when dereferencing', async function () {
      let error: Error | undefined;

      try {
        await deref(JSON.stringify(definition), { flatten: false }, restricted);
      } catch (e) {
        error = e as Error;
      }

      assert.match(error!.message, /Error while dereferencing file/);
    });

    describe('with resolverOpts that only restrict URLs', function () {
      const urlOnly = getLanguageService({
        ...context,
        referenceOptions: { resolve: { resolverOpts: { urlAllowList: [] } } } as any,
      });

      after(function () {
        urlOnly.terminate();
      });

      it('does not allow local files when flattening', async function () {
        let error: Error | undefined;

        try {
          await deref(JSON.stringify(definition), {}, urlOnly);
        } catch (e) {
          error = e as Error;
        }

        assert.match(error!.message, /Error while flattening file/);
      });

      it('does not allow local files when dereferencing', async function () {
        let error: Error | undefined;

        try {
          await deref(JSON.stringify(definition), { flatten: false }, urlOnly);
        } catch (e) {
          error = e as Error;
        }

        assert.match(error!.message, /Error while dereferencing file/);
      });
    });

    describe('with dereference options', function () {
      const circularDefinition = JSON.stringify({
        openapi: '3.0.3',
        info,
        paths: {},
        components: { schemas: { Node: { $ref: './circular.json#/Node' } } },
      });
      const strict = getLanguageService({
        ...context,
        referenceOptions: { dereference: { circular: 'error' } } as any,
      });

      after(function () {
        strict.terminate();
      });

      it('flattens a circular external reference by default', async function () {
        const flattened = JSON.parse(await deref(circularDefinition));

        assert.property(flattened.components.schemas, 'Node');
      });

      it('applies dereference.circular when flattening', async function () {
        let error: Error | undefined;

        try {
          await deref(circularDefinition, {}, strict);
        } catch (e) {
          error = e as Error;
        }

        assert.match(error!.message, /Error while flattening file/);
      });
    });
  });
});
