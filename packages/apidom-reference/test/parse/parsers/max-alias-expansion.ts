import { assert } from 'chai';
import { ParseResultElement } from '@swagger-api/apidom-core';

import File from '../../../src/File.ts';
import OpenAPIYAML2Parser from '../../../src/parse/parsers/openapi-yaml-2/index.ts';
import OpenAPIYAML3_0Parser from '../../../src/parse/parsers/openapi-yaml-3-0/index.ts';
import OpenAPIYAML3_1Parser from '../../../src/parse/parsers/openapi-yaml-3-1/index.ts';
import OpenAPIYAML3_2Parser from '../../../src/parse/parsers/openapi-yaml-3-2/index.ts';
import AsyncAPIYAML2Parser from '../../../src/parse/parsers/asyncapi-yaml-2/index.ts';
import AsyncAPIYAML3Parser from '../../../src/parse/parsers/asyncapi-yaml-3/index.ts';
import ArazzoYAML1Parser from '../../../src/parse/parsers/arazzo-yaml-1/index.ts';
import A2AYAML1Parser from '../../../src/parse/parsers/a2a-yaml-1/index.ts';
import JSONSchemaYAML2020_12Parser from '../../../src/parse/parsers/json-schema-yaml-2020-12/index.ts';
import APIDesignSystemsYAMLParser from '../../../src/parse/parsers/api-design-systems-yaml/index.ts';
import YAMLParser from '../../../src/parse/parsers/yaml-1-2/index.ts';

interface YamlParser {
  maxAliasExpansion?: number;
  parse(file: File): Promise<ParseResultElement>;
}

const parsers: [string, (options?: { maxAliasExpansion?: number }) => YamlParser][] = [
  ['OpenAPIYAML2Parser', (options) => new OpenAPIYAML2Parser(options)],
  ['OpenAPIYAML3_0Parser', (options) => new OpenAPIYAML3_0Parser(options)],
  ['OpenAPIYAML3_1Parser', (options) => new OpenAPIYAML3_1Parser(options)],
  ['OpenAPIYAML3_2Parser', (options) => new OpenAPIYAML3_2Parser(options)],
  ['AsyncAPIYAML2Parser', (options) => new AsyncAPIYAML2Parser(options)],
  ['AsyncAPIYAML3Parser', (options) => new AsyncAPIYAML3Parser(options)],
  ['ArazzoYAML1Parser', (options) => new ArazzoYAML1Parser(options)],
  ['A2AYAML1Parser', (options) => new A2AYAML1Parser(options)],
  ['JSONSchemaYAML2020_12Parser', (options) => new JSONSchemaYAML2020_12Parser(options)],
  ['APIDesignSystemsYAMLParser', (options) => new APIDesignSystemsYAMLParser(options)],
  ['YAMLParser', (options) => new YAMLParser(options)],
];

// expanding both aliases adds 2 * 8 YAML AST nodes (sequence, scalars and punctuation)
const data = 'a: &a [1, 2, 3]\nb: [*a, *a]';
const limitMessage = 'Alias expansion limit of 4 nodes exceeded';

describe('parsers', function () {
  context('maxAliasExpansion', function () {
    parsers.forEach(([name, createParser]) => {
      context(name, function () {
        specify('should resolve aliases with the default limit', async function () {
          const file = new File({ uri: '/path/to/file.yaml', data });
          const result = await createParser().parse(file);

          assert.lengthOf(result.errors, 0);
        });

        specify('should pass maxAliasExpansion option to the parser adapter', async function () {
          const file = new File({ uri: '/path/to/file.yaml', data });
          const result = await createParser({ maxAliasExpansion: 4 }).parse(file);

          assert.deepEqual(result.errors.toValue(), [limitMessage]);
        });

        specify('should respect maxAliasExpansion assigned as parser option', async function () {
          const file = new File({ uri: '/path/to/file.yaml', data });
          // apidom-reference assigns `parse.parserOpts` to parser instances
          const parser = Object.assign(createParser(), { maxAliasExpansion: 4 });
          const result = await parser.parse(file);

          assert.deepEqual(result.errors.toValue(), [limitMessage]);
        });
      });
    });
  });
});
