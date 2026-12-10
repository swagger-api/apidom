import { assert } from 'chai';

import {
  YamlAlias,
  YamlAnchor,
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
