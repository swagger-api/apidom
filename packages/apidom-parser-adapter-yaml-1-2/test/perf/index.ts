import Benchmark from 'benchmark';
import type { Event } from 'benchmark';

import parseSyntacticAnalysisIndirectBench from './parse-syntactic-analysis-indirect.ts';
import lexicalAnalysisBench from './lexical-analysis.ts';
import parseAliasesBench from './parse-aliases.ts';
import parseAliasesExpandedBench from './parse-aliases-expanded.ts';

const suite = new Benchmark.Suite();

suite
  .add(parseSyntacticAnalysisIndirectBench)
  .add(lexicalAnalysisBench)
  // same document with aliases (indirect analysis) and with aliases expanded (direct analysis)
  .add(parseAliasesBench)
  .add(parseAliasesExpandedBench)
  // add listeners
  .on('cycle', function (event: Event) {
    console.info(String(event.target));
  })
  .on('complete', function () {
    console.info('\nAll benchmarks have completed');
  })
  // run
  .run();
