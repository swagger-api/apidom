import { assert } from 'chai';
import { toValue } from '@swagger-api/apidom-core';

import lexicalAnalysis from '../../src/lexical-analysis/node.ts';
import directAnalysis, { FallbackNeeded } from '../../src/syntactic-analysis/direct/index.ts';
import { parse } from '../../src/adapter-node.ts';
import generateAliasesSource from '../perf/generate-aliases-source.ts';

const aliases = generateAliasesSource({ expanded: false });
const expanded = generateAliasesSource({ expanded: true });

describe('syntactic analysis', function () {
  context('given document without anchors and aliases', function () {
    specify('should be handled by the direct analysis', async function () {
      const cst = await lexicalAnalysis(expanded);
      try {
        assert.doesNotThrow(() => directAnalysis(cst));
      } finally {
        cst.delete();
      }
    });
  });

  context('given document with anchors and aliases', function () {
    specify('should fall back to the indirect analysis', async function () {
      const cst = await lexicalAnalysis(aliases);
      try {
        assert.throws(() => directAnalysis(cst), FallbackNeeded);
      } finally {
        cst.delete();
      }
    });

    specify('should produce the same value as the expanded document', async function () {
      const aliasesResult = await parse(aliases);
      const expandedResult = await parse(expanded);

      assert.lengthOf(aliasesResult.annotations, 0);
      assert.deepEqual(toValue(aliasesResult.result), toValue(expandedResult.result));
    });
  });
});
