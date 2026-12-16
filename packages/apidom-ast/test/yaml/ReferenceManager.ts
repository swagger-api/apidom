import { assert } from 'chai';

import {
  YamlAlias,
  YamlAnchor,
  YamlKeyValuePair,
  YamlMapping,
  YamlSequence,
  YamlReferenceError,
  YamlReferenceManager,
  YamlScalar,
  YamlStyle,
  YamlStyleGroup,
} from '../../src/index.ts';

const scalar = (content: string, anchorName?: string) =>
  new YamlScalar({
    content,
    anchor: anchorName === undefined ? undefined : new YamlAnchor({ name: `&${anchorName}` }),
    style: YamlStyle.Plain,
    styleGroup: YamlStyleGroup.Flow,
  });

const mapping = (anchorName: string) =>
  new YamlMapping({
    children: [
      new YamlKeyValuePair({
        children: [scalar('k'), scalar('v')],
        styleGroup: YamlStyleGroup.Flow,
      }),
    ],
    anchor: new YamlAnchor({ name: `&${anchorName}` }),
    style: YamlStyle.Explicit,
    styleGroup: YamlStyleGroup.Flow,
  });

const sequence = (anchorName: string) =>
  new YamlSequence({
    children: [scalar('1'), scalar('2')],
    anchor: new YamlAnchor({ name: `&${anchorName}` }),
    style: YamlStyle.Explicit,
    styleGroup: YamlStyleGroup.Flow,
  });

const alias = (name: string) =>
  new YamlAlias({
    content: `*${name}`,
    startPositionRow: 1,
    startPositionColumn: 3,
    startIndex: 10,
    endPositionRow: 1,
    endPositionColumn: 5,
    endIndex: 12,
  });

const captureError = (fn: () => unknown): YamlReferenceError => {
  try {
    fn();
  } catch (error) {
    if (error instanceof YamlReferenceError) return error;
    throw error;
  }
  return assert.fail('expected YamlReferenceError to be thrown');
};

describe('YamlReferenceManager', function () {
  context('addAnchor', function () {
    specify('should throw when the node has no anchor', function () {
      const referenceManager = new YamlReferenceManager();

      assert.throws(() => referenceManager.addAnchor(scalar('1')), YamlReferenceError);
    });
  });

  context('resolveAlias', function () {
    const anchoredNodes: [string, () => YamlScalar | YamlMapping | YamlSequence][] = [
      ['scalar', () => scalar('1', 'x')],
      ['mapping', () => mapping('x')],
      ['sequence', () => sequence('x')],
    ];

    anchoredNodes.forEach(([kind, createNode]) => {
      context(`given an anchored ${kind}`, function () {
        specify('should return a copy of the anchored node positioned at the alias', function () {
          const referenceManager = new YamlReferenceManager();
          const node = createNode();
          referenceManager.addAnchor(node);
          const resolved = referenceManager.resolveAlias(alias('x'));

          assert.notStrictEqual(resolved, node);
          assert.strictEqual(resolved.type, node.type);
          assert.strictEqual(resolved.children, node.children);
          assert.deepEqual(
            [resolved.startPositionRow, resolved.startPositionColumn, resolved.startIndex],
            [1, 3, 10],
          );
          assert.deepEqual(
            [resolved.endPositionRow, resolved.endPositionColumn, resolved.endIndex],
            [1, 5, 12],
          );
          assert.isUndefined(node.startPositionRow);
        });
      });
    });

    context('given a redefined anchor', function () {
      specify('should resolve to the latest anchor', function () {
        const referenceManager = new YamlReferenceManager();
        referenceManager.addAnchor(scalar('1', 'x'));
        referenceManager.addAnchor(scalar('2', 'x'));
        const resolved = referenceManager.resolveAlias(alias('x')) as YamlScalar;

        assert.strictEqual(resolved.content, '2');
      });
    });

    context('given an open anchor', function () {
      specify('should throw a recursive YamlReferenceError', function () {
        const referenceManager = new YamlReferenceManager();
        referenceManager.openAnchor('&x');
        const error = captureError(() => referenceManager.resolveAlias(alias('x')));

        assert.strictEqual(error.reason, 'recursive');
        assert.strictEqual(error.message, 'Recursive alias "*x"');
      });

      specify('should shadow a finished anchor with the same name', function () {
        const referenceManager = new YamlReferenceManager();
        referenceManager.addAnchor(scalar('1', 'x'));
        referenceManager.openAnchor('&x');
        const error = captureError(() => referenceManager.resolveAlias(alias('x')));

        assert.strictEqual(error.reason, 'recursive');
      });

      specify('should resolve once the anchored node is finished', function () {
        const referenceManager = new YamlReferenceManager();
        referenceManager.openAnchor('&x');
        referenceManager.addAnchor(sequence('x'));
        const resolved = referenceManager.resolveAlias(alias('x'));

        assert.strictEqual(resolved.type, 'sequence');
      });

      specify(
        'should keep a nested anchor with the same name when the outer one is finished',
        function () {
          const referenceManager = new YamlReferenceManager();
          const outerEntry = referenceManager.openAnchor('&x');
          const innerEntry = referenceManager.openAnchor('&x');
          referenceManager.addAnchor(scalar('1', 'x'), innerEntry);
          referenceManager.addAnchor(sequence('x'), outerEntry);
          const resolved = referenceManager.resolveAlias(alias('x')) as YamlScalar;

          assert.strictEqual(resolved.type, 'scalar');
          assert.strictEqual(resolved.content, '1');
        },
      );

      specify(
        'should resolve to the outer anchor when it is finished and the inner is not',
        function () {
          const referenceManager = new YamlReferenceManager();
          const outerEntry = referenceManager.openAnchor('&x');
          referenceManager.openAnchor('&y');
          referenceManager.addAnchor(sequence('x'), outerEntry);
          const resolved = referenceManager.resolveAlias(alias('x'));

          assert.strictEqual(resolved.type, 'sequence');
        },
      );
    });

    context('given an alias without a registered anchor', function () {
      specify('should throw an unresolved YamlReferenceError', function () {
        const referenceManager = new YamlReferenceManager();
        const error = captureError(() => referenceManager.resolveAlias(alias('x')));

        assert.strictEqual(error.reason, 'unresolved');
        assert.strictEqual(error.aliasName, 'x');
        assert.strictEqual(error.message, 'Unresolved alias "*x"');
      });
    });

    context('given an anchor registered under another name', function () {
      specify('should throw an unresolved YamlReferenceError', function () {
        const referenceManager = new YamlReferenceManager();
        referenceManager.addAnchor(scalar('1', 'y'));
        const error = captureError(() => referenceManager.resolveAlias(alias('x')));

        assert.strictEqual(error.reason, 'unresolved');
      });
    });
  });

  context('reset', function () {
    specify('should forget anchors of the previous document', function () {
      const referenceManager = new YamlReferenceManager();
      referenceManager.addAnchor(scalar('1', 'x'));
      referenceManager.reset();
      const error = captureError(() => referenceManager.resolveAlias(alias('x')));

      assert.strictEqual(error.reason, 'unresolved');
    });
  });
});
