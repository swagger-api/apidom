import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assert } from 'chai';
import { toValue } from '@swagger-api/apidom-core';

import lexicalAnalysis from '../../src/lexical-analysis/node.ts';
import directAnalysis, { FallbackNeeded } from '../../src/syntactic-analysis/direct/index.ts';
import { parse } from '../../src/adapter-node.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturesPath = path.join(__dirname, '..', 'perf', 'fixtures');
const aliases = fs.readFileSync(path.join(fixturesPath, 'data-aliases.yaml')).toString();
const expanded = fs.readFileSync(path.join(fixturesPath, 'data-aliases-expanded.yaml')).toString();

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
