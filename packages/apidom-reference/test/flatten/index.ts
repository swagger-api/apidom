import { assert } from 'chai';
import { ObjectElement } from '@swagger-api/apidom-core';

import { flattenApiDOM, UnmatchedFlattenStrategyError, FlattenError } from '../../src/index.ts';

describe('flatten', function () {
  context('given ApiDOM no strategy can flatten', function () {
    specify('should throw UnmatchedFlattenStrategyError', async function () {
      try {
        await flattenApiDOM(new ObjectElement({ a: 1 }));
        assert.fail('should throw');
      } catch (error) {
        assert.instanceOf(error, UnmatchedFlattenStrategyError);
        assert.instanceOf(error, FlattenError);
      }
    });
  });
});
