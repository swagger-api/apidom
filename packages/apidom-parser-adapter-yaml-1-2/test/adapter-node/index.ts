import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assert, expect } from 'chai';
import { YamlTagError } from '@swagger-api/apidom-ast';
import {
  toValue,
  toJSON,
  isObjectElement,
  isParseResultElement,
  sexprs,
  isStringElement,
} from '@swagger-api/apidom-core';

import * as adapter from '../../src/adapter-node.ts';
import aliasesSuite from '../shared/aliases.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const spec = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'sample-data.yaml')).toString();

describe('adapter-node', function () {
  context('given valid YAML 1.2', function () {
    specify('should detect proper media type', async function () {
      assert.isTrue(await adapter.detect(spec));
    });
  });

  context('given non YAML 1.2', function () {
    specify('should detect proper media type', async function () {
      assert.isFalse(
        await adapter.detect(`
      !!Invalid yaml:
         "some: key" :
        - "no quotes here: value"
        - list without separator
        another_key: "value" other_key: value
      [no_key]
      :another_invalid_struct!
      `),
      );
    });
  });

  context('given invalid(1) YAML 1.2', function () {
    specify('should detect proper media type', async function () {
      assert.isTrue(
        await adapter.detect(`
        openapi: 3.1.0
        info:
          summary: Update an existing pet
          desc
          title: test title
      `),
      );
    });
  });

  context('given invalid(2) YAML 1.2', function () {
    specify('should detect proper media type', async function () {
      assert.isTrue(
        await adapter.detect(`
        asyncapi: 2.4.0
        info:
          version: '1.0.0'
           title: Something # Badly indented
      `),
      );
    });
  });

  it('should parse', async function () {
    const parseResult = await adapter.parse(spec, {
      sourceMap: true,
    });

    assert.isTrue(isParseResultElement(parseResult));
    assert.isTrue(isObjectElement(parseResult.result));
    expect(sexprs(parseResult)).toMatchSnapshot();
  });

  it('should preserve extra indentation in a literal block scalar', async function () {
    const { result } = await adapter.parse('block: |\n  text\n   more\n');

    assert.deepEqual(toValue(result), { block: 'text\n more\n' });
  });

  it('should retain a key-only flow mapping entry with a null value', async function () {
    const { result } = await adapter.parse('{key, other: value}\n');

    assert.deepEqual(toValue(result), { key: null, other: 'value' });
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

  context('given valid YAML 1.2 with very long mapping key', function () {
    specify('should parse', async function () {
      const parseResult = await adapter.parse(`/${'a'.repeat(256)}: test`);

      assert.isFalse(parseResult.isEmpty);
      expect(toValue(parseResult)).toMatchSnapshot();
    });
  });

  context('given invalid YAML 1.2 with indentation syntax error', function () {
    specify('should produce syntax error annotation', async function () {
      const syntaxErrorSpec = `
        asyncapi: 2.4.0
        info:
          version: '1.0.0'
           title: Something # Badly indented
      `;
      const parseResult = await adapter.parse(syntaxErrorSpec, { sourceMap: true });

      assert.isFalse(parseResult.isEmpty);
      assert.strictEqual(toValue(parseResult.errors.get(0)), '(Error YAML syntax error)');
    });
  });

  context('given invalid YAML 1.2 with missing mapping syntax error', function () {
    specify('should produce syntax error annotation', async function () {
      const syntaxErrorSpec = `
        asyncapi: 2.4.0
        info:
          version: '1.0.0'
          title Something # Missing mapping
      `;
      const parseResult = await adapter.parse(syntaxErrorSpec, { sourceMap: true });

      assert.isTrue(parseResult.isEmpty);
      assert.strictEqual(toValue(parseResult.errors.get(0)), '(Error YAML syntax error)');
    });
  });

  context('given valid YAML 1.2 with unrecognized tag', function () {
    specify('should throw error', async function () {
      const unknownTagSpec = 'prop: !!unknowntag value';

      try {
        await adapter.parse(unknownTagSpec);
        assert.fail('should throw YamlTagError');
        // @ts-ignore
      } catch (error: YamlTagError) {
        assert.instanceOf(error, YamlTagError);
        assert.include(error, {
          specificTagName: 'tag:yaml.org,2002:unknowntag',
          explicitTagName: '!!unknowntag',
          tagKind: 'Scalar',
          nodeCanonicalContent: undefined,
        });
        expect(error.tagStartPositionRow).to.equal(0);
        expect(error.tagStartPositionColumn).to.equal(6);
        expect(error.tagStartPositionIndex).to.equal(6);
        expect(error.tagEndPositionRow).to.equal(0);
        expect(error.tagEndPositionColumn).to.equal(18);
        expect(error.tagEndPositionIndex).to.equal(18);
      }
    });
  });

  context('given valid YAML 1.2 with node content failing constraints imposed by tag', function () {
    specify('should throw error', async function () {
      const unknownTagSpec = 'prop: !!int value';

      try {
        await adapter.parse(unknownTagSpec);
        assert.fail('should throw YamlTagError');
        // @ts-ignore
      } catch (error: YamlTagError) {
        assert.instanceOf(error, YamlTagError);
        assert.include(error, {
          specificTagName: 'tag:yaml.org,2002:int',
          explicitTagName: '!!int',
          tagKind: 'Scalar',
          nodeCanonicalContent: 'value',
        });
        expect(error.tagStartPositionRow).to.equal(0);
        expect(error.tagStartPositionColumn).to.equal(6);
        expect(error.tagStartPositionIndex).to.equal(6);
        expect(error.tagEndPositionRow).to.equal(0);
        expect(error.tagEndPositionColumn).to.equal(11);
        expect(error.tagEndPositionIndex).to.equal(11);
      }
    });
  });

  context('given valid YAML 1.2 with more than 32768 lines', function () {
    specify('should parse', async function () {
      this.timeout(10000);
      const parseResult = await adapter.parse('test: 123\n'.repeat(32800));

      assert.isFalse(parseResult.isEmpty);
      assert.isTrue(isObjectElement(parseResult.result));
      assert.lengthOf(parseResult.errors, 0);
    });

    specify('should handle concurrency spikes', async function () {
      this.timeout(30000);

      Array.from({ length: 100 }).forEach(async () => {
        await adapter.parse('test: 123\n'.repeat(32800));
      });

      const parseResult = await adapter.parse('test: 123\n'.repeat(32800));

      assert.isFalse(parseResult.isEmpty);
      assert.isTrue(isObjectElement(parseResult.result));
      assert.lengthOf(parseResult.errors, 0);
    });
  });

  context('given an alias', function () {
    specify('should analyze unresolved alias as string and report an error', async function () {
      const result = await adapter.parse('*alias');
      assert.isTrue(isStringElement(result.result));
      assert.strictEqual(toValue(result.result), '*alias');
      assert.deepEqual(result.errors.toValue(), ['Unresolved alias "*alias"']);
    });
  });

  context('anchors and aliases', function () {
    aliasesSuite(() => adapter);
  });

  context('given single-quote scalar containing only space characters', function () {
    specify('should parse all space characters', async function () {
      const result = await adapter.parse("' '");
      assert.strictEqual(result.toValue()[0], ' ');
    });
  });

  context('given double-quote scalar containing only space characters', function () {
    specify('should parse all space characters', async function () {
      const result = await adapter.parse('" "');
      assert.strictEqual(result.toValue()[0], ' ');
    });
  });

  context('given integers outside the safe integer range', function () {
    context('given direct syntactic analysis', function () {
      specify('should preserve them exactly', async function () {
        const yaml =
          'max: 9223372036854775807\nmin: -9223372036854775808\nuint: 18446744073709551615\n';
        const { result } = await adapter.parse(yaml);

        assert.strictEqual(
          toJSON(result!),
          '{"max":9223372036854775807,"min":-9223372036854775808,"uint":18446744073709551615}',
        );
      });
    });

    context('given indirect syntactic analysis', function () {
      specify('should preserve them exactly', async function () {
        const yaml = 'max: &max 9223372036854775807\nmin: -9223372036854775808\n';
        const { result } = await adapter.parse(yaml);

        assert.strictEqual(
          toJSON(result!),
          '{"max":9223372036854775807,"min":-9223372036854775808}',
        );
      });
    });

    context('given explicit !!int tag', function () {
      specify('should preserve them exactly', async function () {
        const { result } = await adapter.parse('max: !!int 9223372036854775807');

        assert.strictEqual(toJSON(result!), '{"max":9223372036854775807}');
      });
    });
  });
});
