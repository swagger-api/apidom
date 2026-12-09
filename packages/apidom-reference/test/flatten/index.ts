import { assert } from 'chai';
import { ObjectElement } from '@swagger-api/apidom-core';

import {
  flattenApiDOM,
  options as defaultOptions,
  UnmatchedFlattenStrategyError,
  FlattenError,
} from '../../src/index.ts';
import type { ApiDOMReferenceOptions } from '../../src/index.ts';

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

  context('given options without the flatten group', function () {
    specify('should accept complete options that leave the flatten group out', function () {
      // compiles only while `flatten` stays optional in ApiDOMReferenceOptions
      const { parse, resolve, dereference, bundle } = defaultOptions;
      const options: ApiDOMReferenceOptions = { parse, resolve, dereference, bundle };

      assert.notProperty(options, 'flatten');
    });
  });
});
