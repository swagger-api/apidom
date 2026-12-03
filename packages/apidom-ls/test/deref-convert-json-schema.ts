import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { DiagnosticSeverity } from 'vscode-languageserver-types';
import { assert } from 'chai';
import { ConvertError } from '@swagger-api/apidom-converter';
import { toValue } from '@swagger-api/apidom-core';
import { parse as parseYAML } from '@swagger-api/apidom-parser-adapter-yaml-1-2';

import getLanguageService from '../src/apidom-language-service.ts';
import {
  type DerefContext,
  Format,
  type LanguageServiceContext,
  type ValidationContext,
} from '../src/apidom-language-types.ts';
import { metadata } from './metadata.ts';
import { logLevel, logPerformance } from './test-utils.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const baseURI = path.join(__dirname, 'fixtures', 'deref', 'root.json');

const info = { title: 'Conversion', version: '1.0.0' };

const yamlDefinition = `openapi: 3.0.3
info:
  title: Conversion
  version: 1.0.0
paths: {}
components:
  schemas:
    Pet:
      type: [string, "null"]
      const: cat
    PetRef:
      $ref: '#/components/schemas/Pet'
`;

const yamlDefinitionWithExternalRef = `openapi: 3.0.3
info:
  title: Conversion
  version: 1.0.0
paths: {}
components:
  schemas:
    Pet:
      $ref: './json-schema-2020-12/root.yaml#/$defs/Pet'
`;

describe('apidom-ls-deref-convert-json-schema', function () {
  const context: LanguageServiceContext = {
    metadata: metadata(),
    performanceLogs: logPerformance,
    logLevel,
  };

  const languageService = getLanguageService(context);

  const deref = async (definition: object, derefContext: DerefContext = {}) => {
    const text = JSON.stringify(definition);
    const doc = TextDocument.create('foo://bar/convert.json', 'json', 0, text);

    const result = await languageService.doDeref(doc, {
      format: Format.JSON,
      baseURI,
      convertJSONSchema: true,
      ...derefContext,
    });

    return JSON.parse(result);
  };

  after(function () {
    languageService.terminate();
  });

  describe('given convertJSONSchema and an OpenAPI 3.0.3 definition', function () {
    it('converts JSON schema keywords and dereference internal', async function () {
      const { components } = await deref({
        openapi: '3.0.3',
        info,
        paths: {},
        components: {
          schemas: {
            Pet: { type: ['string', 'null'], const: 'cat' },
            PetRef: { $ref: '#/components/schemas/Pet' },
          },
        },
      });

      const converted = { type: 'string', nullable: true, enum: ['cat'] };

      assert.deepEqual(components.schemas.Pet, converted);
      assert.deepEqual(components.schemas.PetRef, converted);
    });

    it('inlines and converts a referenced JSON Schema 2020-12 file', async function () {
      const { components } = await deref({
        openapi: '3.0.3',
        info,
        paths: {},
        components: {
          schemas: {
            Pet: { $ref: './json-schema-2020-12/root.json#/$defs/Pet' },
          },
        },
      });

      const converted = {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', example: 'Rex' },
          kind: { enum: ['dog'] },
          tag: { type: 'string', nullable: true },
        },
      };

      assert.deepEqual(components.schemas.Pet, converted);
    });

    it('keeps refs to moved keywords resolvable', async function () {
      const { components } = await deref({
        openapi: '3.0.3',
        info,
        paths: {},
        components: {
          schemas: {
            Owner: {
              type: 'object',
              $defs: { Name: { type: 'string', minLength: 1 } },
              properties: { name: { $ref: '#/components/schemas/Owner/$defs/Name' } },
            },
          },
        },
      });

      const { Owner } = components.schemas;

      assert.notProperty(Owner, '$defs');
      assert.deepEqual(Owner['x-conversion-$defs'].Name, { type: 'string', minLength: 1 });
      assert.deepEqual(Owner.properties.name, { type: 'string', minLength: 1 });
    });

    it('rejects when conversion fails', async function () {
      try {
        await deref({
          openapi: '3.0.3',
          info,
          paths: {},
          components: {
            schemas: {
              Pet: {
                $ref: './json-schema-2020-12/root.json#missing',
              },
            },
          },
        });

        assert.fail('throws ConvertError');
      } catch (error) {
        assert.instanceOf(error, ConvertError);
      }
    });
  });

  describe('given convertJSONSchema is not set', function () {
    it('only dereferences', async function () {
      const { components } = await deref(
        {
          openapi: '3.0.3',
          info,
          paths: {},
          components: {
            schemas: {
              Pet: {
                const: 'cat',
              },
            },
          },
        },
        {
          convertJSONSchema: undefined,
        },
      );

      assert.deepEqual(components.schemas.Pet, { const: 'cat' });
    });
  });

  describe('given convertJSONSchema and an OpenAPI 3.1.0 definition', function () {
    it('leaves definition unconverted', async function () {
      const { openapi, components } = await deref({
        openapi: '3.1.0',
        info,
        paths: {},
        components: {
          schemas: {
            Pet: {
              const: 'cat',
            },
          },
        },
      });

      assert.strictEqual(openapi, '3.1.0');
      assert.deepEqual(components.schemas.Pet, { const: 'cat' });
    });
  });

  describe('given convertJSONSchema and an OpenAPI 3.0.3 YAML definition', function () {
    const derefYAML = async (definition: string) => {
      const doc = TextDocument.create('foo://bar/convert.yaml', 'yaml', 0, definition);

      const result = await languageService.doDeref(doc, {
        format: Format.YAML,
        baseURI,
        convertJSONSchema: true,
      });

      const { result: parsed } = await parseYAML(result);

      return toValue(parsed);
    };

    it('converts JSON schema keywords and serializes YAML', async function () {
      const { components } = await derefYAML(yamlDefinition);
      const converted = { type: 'string', nullable: true, enum: ['cat'] };

      assert.deepEqual(components.schemas.Pet, converted);
      assert.deepEqual(components.schemas.PetRef, converted);
    });

    it('inlines and converts a referenced JSON schema 2020-12 YAML file', async function () {
      const { components } = await derefYAML(yamlDefinitionWithExternalRef);

      const converted = {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', example: 'Rex' },
          tag: { type: 'string', nullable: true },
          kind: { enum: ['dog'] },
        },
      };

      assert.deepEqual(components.schemas.Pet, converted);
    });
  });

  describe('given convertJSONSchema and an OpenAPI 2.0 definition', function () {
    it('converts JSON schema keywords and dereference internal', async function () {
      const { swagger, definitions } = await deref({
        swagger: '2.0',
        info,
        paths: {},
        definitions: {
          Pet: { type: ['string', 'null'], const: 'cat' },
          PetRef: { $ref: '#/definitions/Pet' },
        },
      });

      const converted = { type: 'string', enum: ['cat'], 'x-nullable': true };

      assert.strictEqual(swagger, '2.0');
      assert.deepEqual(definitions.Pet, converted);
      assert.deepEqual(definitions.PetRef, converted);
    });

    it('inlines and converts a referenced JSON Schema 2020-12 file', async function () {
      const { definitions } = await deref({
        swagger: '2.0',
        info,
        paths: {},
        definitions: {
          Pet: { $ref: './json-schema-2020-12/root.json#/$defs/Pet' },
        },
      });

      assert.deepEqual(definitions.Pet, {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', example: 'Rex' },
          kind: { enum: ['dog'] },
          tag: { type: 'string', 'x-nullable': true },
        },
      });
    });

    it('produces a definition without validation errors', async function () {
      const definition = {
        swagger: '2.0',
        info,
        paths: {
          '/pets': {
            get: {
              responses: {
                200: {
                  description: 'pets',
                  schema: { type: 'array', items: { $ref: '#/definitions/Pet' } },
                },
              },
            },
          },
        },
        definitions: {
          Pet: { $ref: './json-schema-2020-12/root.json#/$defs/Pet' },
          Choice: {
            anyOf: [{ type: 'string' }, { type: 'integer' }],
            prefixItems: [{ type: 'string' }],
            type: ['array', 'null'],
          },
          Never: false,
        },
      };
      const validationContext: ValidationContext = {
        comments: DiagnosticSeverity.Error,
        maxNumberOfProblems: 100,
        relatedInformation: false,
      };
      const errors = async (value: object, uri: string) => {
        const doc = TextDocument.create(uri, 'json', 0, JSON.stringify(value));
        const diagnostics = await languageService.doValidation(doc, validationContext);
        return diagnostics.filter((diagnostic) => diagnostic.severity === DiagnosticSeverity.Error);
      };

      assert.isNotEmpty(await errors(definition, 'foo://bar/original.json'));
      assert.deepEqual(await errors(await deref(definition), 'foo://bar/converted.json'), []);
    });
  });

  describe('given convertJSONSchema is not set and an OpenAPI 2.0 definition', function () {
    it('only dereferences', async function () {
      const { definitions } = await deref(
        { swagger: '2.0', info, paths: {}, definitions: { Pet: { const: 'cat' } } },
        { convertJSONSchema: false },
      );

      assert.deepEqual(definitions.Pet, { const: 'cat' });
    });
  });

  describe('given referenceOptions of the language service', function () {
    const run = (service: ReturnType<typeof getLanguageService>, derefContext: DerefContext) => {
      const text = JSON.stringify({
        openapi: '3.0.3',
        info,
        paths: {},
        components: { schemas: { Node: { $ref: '../flatten/circular.json#/Node' } } },
      });
      const doc = TextDocument.create('foo://bar/convert.json', 'json', 0, text);

      return service.doDeref(doc, {
        format: Format.JSON,
        baseURI,
        convertJSONSchema: true,
        ...derefContext,
      });
    };

    const withOptions = (referenceOptions: object) =>
      getLanguageService({
        ...context,
        referenceOptions: referenceOptions as LanguageServiceContext['referenceOptions'],
      });

    it('converts a circular external reference by default', async function () {
      const result = JSON.parse(await run(languageService, { flatten: true }));

      assert.property(result.components.schemas, 'Node');
    });

    describe('with dereference options', function () {
      const strict = withOptions({ dereference: { circular: 'error' } });

      after(function () {
        strict.terminate();
      });

      it('applies dereference.circular when converting', async function () {
        try {
          await run(strict, { flatten: false });

          assert.fail('throws ConvertError');
        } catch (error) {
          assert.instanceOf(error, ConvertError);
        }
      });

      it('applies dereference.circular when converting before flattening', async function () {
        try {
          await run(strict, { flatten: true });

          assert.fail('throws ConvertError');
        } catch (error) {
          assert.instanceOf(error, ConvertError);
        }
      });
    });

    describe('with a URL allow list', function () {
      const noUrls = withOptions({
        resolve: { resolverOpts: { urlAllowList: [], fileAllowList: ['*'] } },
      });
      const httpsRef = JSON.stringify({
        openapi: '3.0.3',
        info,
        paths: {},
        components: { schemas: { Pet: { $ref: 'https://example.invalid/schema.json#/Pet' } } },
      });

      it('does not fetch an URL it does not allow when converting', async function () {
        const doc = TextDocument.create('foo://bar/convert.json', 'json', 0, httpsRef);

        try {
          await noUrls.doDeref(doc, { format: Format.JSON, baseURI, convertJSONSchema: true });

          assert.fail('throws ConvertError');
        } catch (error) {
          assert.instanceOf(error, ConvertError);
          const causes: string[] = [];

          for (let e = error as Error | undefined; e; e = e.cause as Error | undefined) {
            causes.push(e.constructor.name);
          }

          assert.include(causes, 'UnmatchedResolverError');
        } finally {
          noUrls.terminate();
        }
      });
    });
  });
});
