import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assert, expect } from 'chai';
import dedent from 'dedent';
import {
  isParseResultElement,
  isStringElement,
  sexprs,
  hasElementSourceMap,
  toValue,
  Element,
} from '@swagger-api/apidom-core';
import {
  isOpenApi3_0Element,
  isOperationElement,
  isParameterElement,
  isResponseElement,
  isSchemaElement,
  OpenApi3_0Element,
} from '@swagger-api/apidom-ns-openapi-3-0';

import * as adapter from '../src/adapter.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const jsonSpec = fs.readFileSync(path.join(__dirname, 'fixtures', 'sample-api.json')).toString();
const yamlSpec = fs.readFileSync(path.join(__dirname, 'fixtures', 'sample-api.yaml')).toString();

describe('adapter', function () {
  context('given definition in YAML 1.2 format', function () {
    specify('should detect proper media type', async function () {
      assert.isTrue(await adapter.detect(yamlSpec));
    });

    specify('should not detect minor version bump', async function () {
      assert.isFalse(await adapter.detect('openapi: "3.1.0"'));
    });

    specify('should detect patch version bump', async function () {
      assert.isTrue(await adapter.detect('openapi: "3.0.24"'));
    });

    specify('should not detect minor and patch version bump', async function () {
      assert.isFalse(await adapter.detect('openapi: "3.1.4"'));
    });
  });

  context('given definition in JSON format', function () {
    specify('should detect proper media type', async function () {
      assert.isTrue(await adapter.detect(jsonSpec));
    });
  });

  context('given definition of unknown type', function () {
    specify('should detect proper media type', async function () {
      assert.isFalse(await adapter.detect('"asyncapi": "2.6.0"'));
    });
  });

  it('should parse', async function () {
    const parseResult = await adapter.parse(yamlSpec, { sourceMap: true });

    assert.isTrue(isParseResultElement(parseResult));
    assert.isTrue(isOpenApi3_0Element(parseResult.api));
    expect(sexprs(parseResult)).toMatchSnapshot();
  });

  context('given zero byte empty file', function () {
    specify('should return empty parse result', async function () {
      const parseResult = await adapter.parse('', { sourceMap: true });

      assert.isTrue(parseResult.isEmpty);
    });
  });

  context('given non-zero byte empty file', function () {
    specify('should return empty parser result', async function () {
      const parseResult = await adapter.parse('  ', { sourceMap: true });

      assert.isTrue(parseResult.isEmpty);
    });
  });

  context('given invalid yaml file', function () {
    specify('should return empty parser result', async function () {
      const parseResult = await adapter.parse(' %YAML x ', { sourceMap: true });

      assert.isTrue(parseResult.isEmpty);
    });
  });

  context('given YAML with empty node', function () {
    specify('should generate source maps', async function () {
      const yamlSource = dedent`
        mapping:
          sub-mapping:
      `;

      const { result } = await adapter.parse(yamlSource, { sourceMap: true });
      // @ts-ignore
      const subMappingValue = result.get('mapping').get('sub-mapping');

      assert.isTrue(hasElementSourceMap(subMappingValue));
    });
  });

  context('detectionRegExp', function () {
    specify('should detect version ranges in forward compatible way', function () {
      assert.isTrue(adapter.detectionRegExp.test('openapi: 3.0.0'));
      assert.isTrue(adapter.detectionRegExp.test('openapi: 3.0.1'));
      assert.isTrue(adapter.detectionRegExp.test('openapi: 3.0.2'));
      assert.isTrue(adapter.detectionRegExp.test('openapi: 3.0.3'));
      assert.isTrue(adapter.detectionRegExp.test('openapi: 3.0.4'));
      assert.isTrue(adapter.detectionRegExp.test('openapi: 3.0.5'));
      assert.isTrue(adapter.detectionRegExp.test('openapi: 3.0.6'));
      assert.isTrue(adapter.detectionRegExp.test('openapi: 3.0.145'));
    });

    specify('should reject rc version ranges', function () {
      assert.isFalse(adapter.detectionRegExp.test('openapi: 3.0.0-rc2'));
      assert.isFalse(adapter.detectionRegExp.test('openapi: 3.0.0-rc1'));
      assert.isFalse(adapter.detectionRegExp.test('openapi: 3.0.0-rc0'));
    });

    specify('should reject invalid version ranges', function () {
      assert.isFalse(adapter.detectionRegExp.test('openapi: 3.1.145'));
      assert.isFalse(adapter.detectionRegExp.test('openapi: 3.1.0'));
      assert.isFalse(adapter.detectionRegExp.test('openapi: 3.01.0'));
      assert.isFalse(adapter.detectionRegExp.test('openapi: 3.0.01'));
      assert.isFalse(adapter.detectionRegExp.test('openapi: 3.0.1-rc1'));
    });
  });

  context('given definition using YAML anchors and aliases', function () {
    const anchorsAliasesSpec = fs
      .readFileSync(path.join(__dirname, 'fixtures', 'openapi-3-0-anchors-aliases.yaml'))
      .toString();
    const at = (element: Element | undefined, ...keys: (string | number)[]): Element | undefined =>
      // @ts-ignore
      keys.reduce((acc, key) => acc?.get(key), element);

    specify('should parse without annotations', async function () {
      const parseResult = await adapter.parse(anchorsAliasesSpec);

      assert.isTrue(isOpenApi3_0Element(parseResult.api));
      assert.lengthOf(parseResult.annotations, 0);
    });

    specify('should resolve aliased descriptions and summaries', async function () {
      const parseResult = await adapter.parse(anchorsAliasesSpec);
      const paths = at(parseResult.api, 'paths');
      const descriptions = [
        ['/accounts', 'get', '200', 'Successful response'],
        ['/accounts', 'get', '400', 'Bad request'],
        ['/accounts', 'post', '201', 'Successful response'],
        ['/accounts', 'post', '400', 'Bad request'],
        ['/accounts/{id}', 'get', '200', 'Successful response'],
        ['/accounts/{id}', 'get', '400', 'Bad request'],
        ['/accounts/{id}', 'delete', '204', 'Successful response'],
        ['/accounts/{id}', 'delete', '400', 'Bad request'],
      ];

      descriptions.forEach(([pathTemplate, method, status, expected]) => {
        const operation = at(paths, pathTemplate, method);
        const response = at(operation, 'responses', status);
        const description = at(response, 'description');

        assert.isTrue(isOperationElement(operation));
        assert.isTrue(isResponseElement(response), `${pathTemplate} ${method} ${status}`);
        assert.isTrue(isStringElement(description));
        assert.strictEqual(toValue(description), expected);
      });
      assert.strictEqual(toValue(at(paths, '/accounts/{id}', 'get', 'summary')), 'List accounts');
    });

    specify('should refract aliased Schema Objects into SchemaElement', async function () {
      const parseResult = await adapter.parse(anchorsAliasesSpec);
      const paths = at(parseResult.api, 'paths');
      const json = ['content', 'application/json', 'schema'];
      const schemas = [
        at(paths, '/accounts', 'get', 'responses', '200', ...json),
        at(paths, '/accounts', 'post', 'requestBody', ...json),
        at(paths, '/accounts', 'post', 'responses', '201', ...json),
        at(paths, '/accounts/{id}', 'get', 'responses', '200', ...json),
      ];
      const expected = { type: 'object', properties: { id: { type: 'string' } } };

      schemas.forEach((schema) => {
        assert.isTrue(isSchemaElement(schema));
        assert.isTrue(isSchemaElement(at(schema, 'properties', 'id')));
        assert.deepEqual(toValue(schema), expected);
      });
      assert.strictEqual(new Set(schemas).size, schemas.length);
    });

    specify('should refract aliased Parameter Objects into ParameterElement', async function () {
      const parseResult = await adapter.parse(anchorsAliasesSpec);
      const api = parseResult.api as OpenApi3_0Element;
      const getParameter = at(api, 'paths', '/accounts/{id}', 'get', 'parameters', 0);
      const deleteParameter = at(api, 'paths', '/accounts/{id}', 'delete', 'parameters', 0);

      assert.isTrue(isParameterElement(getParameter));
      assert.isTrue(isParameterElement(deleteParameter));
      assert.notStrictEqual(getParameter, deleteParameter);
      assert.deepEqual(toValue(deleteParameter), toValue(getParameter));
      assert.isTrue(isSchemaElement(at(deleteParameter, 'schema')));
    });

    specify('should honor maxAliasExpansion option', async function () {
      const parseResult = await adapter.parse(anchorsAliasesSpec, { maxAliasExpansion: 5 });

      assert.isTrue(isOpenApi3_0Element(parseResult.api));
      assert.deepEqual(parseResult.errors.toValue(), ['Alias expansion limit of 5 nodes exceeded']);
    });
  });
});
