import { assert } from 'chai';
import {
  toValue,
  isStringElement,
  ParseResultElement,
  ObjectElement,
  ArrayElement,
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
const position = (element: Element | undefined) => [
  element?.startPositionRow,
  element?.startPositionColumn,
  element?.startIndex,
  element?.endPositionRow,
  element?.endPositionColumn,
  element?.endIndex,
];

/**
 * "Billion laughs": each level aliases the previous one 10 times.
 */
const billionLaughs = (levels: number): string => {
  const names = 'abcdefghijklmnop';
  let source = 'a: &a ["x","x","x","x","x","x","x","x","x","x"]\n';
  for (let i = 1; i < levels; i += 1) {
    const items = Array(10)
      .fill(`*${names[i - 1]}`)
      .join(',');
    source += `${names[i]}: &${names[i]} [${items}]\n`;
  }
  return source;
};

const aliasesSuite = (getAdapter: () => Adapter) => {
  /**
   * Values cross-checked against `yaml` npm 2.9: `parseDocument(src, { version: '1.2' }).toJS()`.
   * ApiDOM differs for empty nodes, which are `""` instead of `null`.
   */
  const resolutionCases: [string, string, unknown][] = [
    ['scalar', 'a: &x 1\nb: *x', { a: 1, b: 1 }],
    ['flow mapping', 'a: &x {k: v}\nb: *x', { a: { k: 'v' }, b: { k: 'v' } }],
    ['flow sequence', 'a: &x [1, 2]\nb: *x', { a: [1, 2], b: [1, 2] }],
    ['block mapping', 'a: &x\n  k: v\nb: *x', { a: { k: 'v' }, b: { k: 'v' } }],
    ['block sequence', 'a: &x\n  - 1\n  - 2\nb: *x', { a: [1, 2], b: [1, 2] }],
    [
      'nested alias in aliased node',
      'a: &x 1\nb: &y {c: *x}\nd: *y',
      { a: 1, b: { c: 1 }, d: { c: 1 } },
    ],
    ['redefined anchor', 'a: &x 1\nb: &x 2\nc: *x', { a: 1, b: 2, c: 2 }],
    ['redefined nested anchor', '&x [&x 1, *x]', [1, 1]],
    ['anchor redefined inside an anchored flow sequence', 'a: &x [&x 1]\nb: *x', { a: [1], b: 1 }],
    [
      'anchor redefined inside an anchored flow mapping',
      'a: &x {k: &x 1}\nb: *x',
      { a: { k: 1 }, b: 1 },
    ],
    [
      'anchor redefined inside an anchored block mapping',
      'a: &x\n  k: &x 1\nb: *x',
      { a: { k: 1 }, b: 1 },
    ],
    [
      'anchor redefined inside an anchored block sequence',
      'a: &x\n  - &x 1\nb: *x',
      { a: [1], b: 1 },
    ],
    [
      'collection anchor redefined inside an anchored collection',
      'a: &x [1, &x [2]]\nb: *x',
      { a: [1, [2]], b: [2] },
    ],
    ['tagged anchor', 'a: &x !!str 1\nb: *x', { a: '1', b: '1' }],
    ['anchor on key', '&k a: 1\nb: *k', { a: 1, b: 'a' }],
    ['alias as key', '&k a: 1\n*k : 2', { a: 2 }],
    ['alias as flow mapping key', '&k a: 1\nb: {*k : 2}', { a: 1, b: { a: 2 } }],
    ['empty anchored node', 'a: &x\nb: *x', { a: '', b: '' }],
    ['empty anchored node in flow sequence', '[&x , *x]', ['', '']],
    ['block sequence item', '- &x 1\n- *x', [1, 1]],
    ['flow sequence item', '[&x 1, *x, 2]', [1, 1, 2]],
    ['anchored document root', '--- &x\na: 1\n...', { a: 1 }],
  ];

  resolutionCases.forEach(([name, source, expected]) => {
    context(`given ${name}`, function () {
      specify('should resolve aliases to the anchored nodes', async function () {
        const result = await getAdapter().parse(source);

        assert.deepEqual(toValue(result.result), expected);
        assert.lengthOf(result.annotations, 0);
      });
    });
  });

  context('given alias of a mapping', function () {
    specify('should not share elements between anchor and alias', async function () {
      const result = await getAdapter().parse('a: &x {k: v}\nb: *x');
      const a = (result.result as ObjectElement).get('a') as ObjectElement;
      const b = (result.result as ObjectElement).get('b') as ObjectElement;

      assert.notStrictEqual(a, b);
      assert.notStrictEqual(a.get('k'), b.get('k'));
      assert.notStrictEqual(a.content, b.content);

      b.set('k', 'changed');
      b.set('n', 'new');

      assert.deepEqual(toValue(a), { k: 'v' });
      assert.deepEqual(toValue(b), { k: 'changed', n: 'new' });
    });

    specify('should not share elements between multiple aliases', async function () {
      const result = await getAdapter().parse('a: &x [{k: v}]\nb: *x\nc: *x');
      const b = (result.result as ObjectElement).get('b') as ArrayElement;
      const c = (result.result as ObjectElement).get('c') as ArrayElement;

      assert.notStrictEqual(b, c);
      assert.notStrictEqual(b.get(0), c.get(0));

      (b.get(0) as ObjectElement).set('k', 'changed');

      assert.deepEqual(toValue(result.result), {
        a: [{ k: 'v' }],
        b: [{ k: 'changed' }],
        c: [{ k: 'v' }],
      });
    });
  });

  context('given alias of a mapping and sourceMap=true', function () {
    specify('should assign alias position to the root of the expanded alias', async function () {
      const result = await getAdapter().parse('a: &x {k: v}\nb: *x', { sourceMap: true });
      const b = (result.result as ObjectElement).get('b');

      assert.deepEqual(position(b), [1, 3, 16, 1, 5, 18]);
    });

    specify('should keep anchored content positions for descendants', async function () {
      const result = await getAdapter().parse('a: &x {k: v}\nb: *x', { sourceMap: true });
      const a = (result.result as ObjectElement).get('a') as ObjectElement;
      const b = (result.result as ObjectElement).get('b') as ObjectElement;

      assert.deepEqual(position(b.getMember('k')), position(a.getMember('k')));
      assert.deepEqual(position(b.get('k')), position(a.get('k')));
      assert.deepEqual(position(b.get('k')), [0, 10, 10, 0, 11, 11]);
    });
  });

  context('given recursive alias', function () {
    const recursiveCases: [string, string, unknown][] = [
      ['in flow mapping', 'a: &x {b: *x}', { a: { b: '*x' } }],
      ['in flow sequence', '&x [*x]', ['*x']],
      ['in block mapping', 'a: &x\n  b: *x', { a: { b: '*x' } }],
      ['shadowing a finished anchor', 'a: &x 1\nb: &x [*x]', { a: 1, b: ['*x'] }],
    ];

    recursiveCases.forEach(([name, source, expected]) => {
      specify(`should keep alias text and report an error (${name})`, async function () {
        const result = await getAdapter().parse(source);

        assert.deepEqual(toValue(result.result), expected);
        assert.deepEqual(errorMessages(result), ['Recursive alias "*x"']);
        assert.lengthOf(result.annotations, 1);
      });
    });

    specify('should keep alias position', async function () {
      const result = await getAdapter().parse('a: &x {b: *x}', { sourceMap: true });
      const a = (result.result as ObjectElement).get('a') as ObjectElement;

      assert.deepEqual(position(a.get('b')), [0, 10, 10, 0, 12, 12]);
      assert.deepEqual(position(result.errors.get(0)), [0, 10, 10, 0, 12, 12]);
    });
  });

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
    specify('should resolve to an empty string and not report an error', async function () {
      const result = await getAdapter().parse('a: &x\nb: *x');

      assert.deepEqual(toValue(result.result), { a: '', b: '' });
      assert.lengthOf(result.errors, 0);
    });

    specify('should resolve when the empty node is tagged first', async function () {
      const result = await getAdapter().parse('a: !!str &x\nb: *x');

      assert.deepEqual(toValue(result.result), { a: '', b: '' });
      assert.lengthOf(result.errors, 0);
    });

    specify('should resolve when the empty node is anchored first', async function () {
      const result = await getAdapter().parse('a: &x !!str\nb: *x');

      assert.deepEqual(toValue(result.result), { a: '', b: '' });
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

  context('given alias expansion over the limit', function () {
    // a flow sequence of n items has 2n + 2 YAML AST nodes: itself, the items, brackets and commas
    // 3 levels expand to 10 * 22 + 10 * 232 = 2540 nodes
    specify('should expand aliases up to the limit', async function () {
      const result = await getAdapter().parse(billionLaughs(3), { maxAliasExpansion: 2540 });
      const c = toValue((result.result as ObjectElement).get('c')) as string[][][];

      assert.lengthOf(result.annotations, 0);
      assert.lengthOf(c, 10);
      assert.deepEqual(c[9][9], Array(10).fill('x'));
    });

    specify('should keep over-limit aliases as text and report an error once', async function () {
      const result = await getAdapter().parse(billionLaughs(3), { maxAliasExpansion: 2539 });
      const c = toValue((result.result as ObjectElement).get('c')) as unknown[];

      assert.deepEqual(errorMessages(result), ['Alias expansion limit of 2539 nodes exceeded']);
      assert.lengthOf(result.annotations, 1);
      // the last alias crosses the limit
      assert.deepEqual(c[8], toValue((result.result as ObjectElement).get('b')));
      assert.strictEqual(c[9], '*b');
    });

    specify('should not expand any alias after the limit is exceeded', async function () {
      // *a adds 8 nodes, *b would add 1
      const source = 'a: &a [1, 2, 3]\nb: &b 1\nc: [*a, *a, *b]';
      const result = await getAdapter().parse(source, { maxAliasExpansion: 9 });

      assert.deepEqual(toValue(result.result), { a: [1, 2, 3], b: 1, c: [[1, 2, 3], '*a', '*b'] });
      assert.deepEqual(errorMessages(result), ['Alias expansion limit of 9 nodes exceeded']);
    });

    specify('should bound billion laughs with the default limit', async function () {
      const start = Date.now();
      const result = await getAdapter().parse(billionLaughs(10));

      assert.deepEqual(errorMessages(result), ['Alias expansion limit of 10000 nodes exceeded']);
      assert.isBelow(Date.now() - start, 5000);
    });

    specify('should expand everything when the limit is disabled', async function () {
      const result = await getAdapter().parse(billionLaughs(4), { maxAliasExpansion: -1 });
      const d = toValue((result.result as ObjectElement).get('d')) as string[][][][];

      assert.lengthOf(result.annotations, 0);
      assert.deepEqual(d[9][9][9], Array(10).fill('x'));
    });

    specify('should count comments within anchored nodes', async function () {
      // an empty flow sequence holding 1000 comments, aliased 10 times
      const comments = Array(1000).fill('  # comment').join('\n');
      const aliases = Array(10).fill('*a').join(', ');
      const source = `a: &a [\n${comments}\n]\nb: [${aliases}]`;
      const result = await getAdapter().parse(source);

      assert.deepEqual(errorMessages(result), ['Alias expansion limit of 10000 nodes exceeded']);
    });

    specify('should report the limit at the alias crossing it', async function () {
      const source = 'a: &a [1, 2, 3]\nb: [*a, *a]';
      const result = await getAdapter().parse(source, { maxAliasExpansion: 8, sourceMap: true });
      const annotation = result.errors.get(0);

      assert.deepEqual(position(annotation), [1, 8, 24, 1, 10, 26]);
    });
  });

  context('given undefined alias and sourceMap=true', function () {
    specify('should assign alias position to the value and the annotation', async function () {
      const result = await getAdapter().parse('b: *x', { sourceMap: true });
      const value = (result.result as ObjectElement).get('b');
      const annotation = result.errors.get(0);

      assert.deepEqual(position(value), [0, 3, 3, 0, 5, 5]);
      assert.deepEqual(position(annotation), [0, 3, 3, 0, 5, 5]);
    });
  });
};

export default aliasesSuite;
