import { assert } from 'chai';
import {
  toValue,
  isStringElement,
  ParseResultElement,
  ObjectElement,
  Element,
} from '@swagger-api/apidom-core';

interface Adapter {
  parse(source: string, options?: Record<string, unknown>): Promise<ParseResultElement>;
}

const errorMessages = (parseResult: ParseResultElement): string[] =>
  parseResult.errors.toValue() as string[];

/**
 * Alias resolution test cases shared by node and browser adapters.
 */
const aliasesSuite = (getAdapter: () => Adapter) => {
  context('given undefined alias', function () {
    specify('should keep alias text and report an error', async function () {
      const result = await getAdapter().parse('b: *x');

      assert.deepEqual(toValue(result.result), { b: '*x' });
      assert.deepEqual(errorMessages(result), ['Unresolved alias "*x"']);
    });

    specify('should not produce any other annotations', async function () {
      const result = await getAdapter().parse('b: *x');

      assert.strictEqual(result.annotations.length, 1);
    });
  });

  context('given alias as the document root', function () {
    specify('should keep alias text and report an error', async function () {
      const result = await getAdapter().parse('*alias');

      assert.isTrue(isStringElement(result.result));
      assert.strictEqual(toValue(result.result), '*alias');
      assert.deepEqual(errorMessages(result), ['Unresolved alias "*alias"']);
    });
  });

  context('given forward alias', function () {
    specify('should keep alias text and report an error', async function () {
      const result = await getAdapter().parse('b: *x\na: &x 1');

      assert.deepEqual(toValue(result.result), { b: '*x', a: 1 });
      assert.deepEqual(errorMessages(result), ['Unresolved alias "*x"']);
    });
  });

  context('given alias referring to an empty anchored node', function () {
    specify('should recognize the anchor and not report an error', async function () {
      const result = await getAdapter().parse('a: &x\nb: *x');

      assert.deepEqual(toValue(result.result), { a: '', b: '*x' });
      assert.lengthOf(result.errors, 0);
    });

    specify('should recognize the anchor when the empty node is tagged first', async function () {
      const result = await getAdapter().parse('a: !!str &x\nb: *x');

      assert.deepEqual(toValue(result.result), { a: '', b: '*x' });
      assert.lengthOf(result.errors, 0);
    });

    specify('should recognize the anchor when the empty node is anchored first', async function () {
      const result = await getAdapter().parse('a: &x !!str\nb: *x');

      assert.deepEqual(toValue(result.result), { a: '', b: '*x' });
      assert.lengthOf(result.errors, 0);
    });
  });

  context('given alias referring to an anchor from another document', function () {
    specify('should not resolve against anchors of the previous document', async function () {
      const result = await getAdapter().parse('a: &x 1\n---\nb: *x');

      assert.deepEqual(toValue(result.result), { a: 1 });
      // only the existing multi-document warning; second document is discarded
      assert.deepEqual(result.warnings.toValue(), [
        'Only first document within YAML stream will be used. Rest will be discarded.',
      ]);
      assert.lengthOf(result.errors, 0);
    });
  });

  context('given a very large number of undefined aliases', function () {
    specify('should report all of them without exceeding the argument limit', async function () {
      this.timeout(60000);
      const count = 200000;
      const source = Array.from({ length: count }, (_, index) => `k${index}: *u${index}`).join(
        '\n',
      );

      const result = await getAdapter().parse(source);

      assert.lengthOf(result.errors, count);
      assert.strictEqual(result.errors.get(0).toValue(), 'Unresolved alias "*u0"');
      assert.strictEqual(
        result.errors.get(count - 1).toValue(),
        `Unresolved alias "*u${count - 1}"`,
      );
    });
  });

  context('given undefined alias and sourceMap=true', function () {
    specify('should assign alias position to the value and the annotation', async function () {
      const result = await getAdapter().parse('b: *x', { sourceMap: true });
      const value = (result.result as ObjectElement).get('b');
      const [annotation] = result.errors;
      const position = (element: Element) => [
        element.startPositionRow,
        element.startPositionColumn,
        element.startIndex,
        element.endPositionRow,
        element.endPositionColumn,
        element.endIndex,
      ];

      assert.deepEqual(position(value), [0, 3, 3, 0, 5, 5]);
      assert.deepEqual(position(annotation), [0, 3, 3, 0, 5, 5]);
    });
  });
};

export default aliasesSuite;
