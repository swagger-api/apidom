import Benchmark from 'benchmark';
import type { Event, Deferred } from 'benchmark';

import { parse } from '../../src/adapter-node.ts';
import generateAliasesSource from './generate-aliases-source.ts';

const source = generateAliasesSource({ expanded: true });

const options = {
  name: 'parse-aliases-expanded',
  defer: true,
  minSamples: 600,
  async fn(deferred: Deferred) {
    await parse(source);
    deferred.resolve();
  },
};

export default options;

// we're running as a script
if (import.meta.url === `file://${process.argv[1]}`) {
  const bench = new Benchmark({
    ...options,
    onComplete(event: Event) {
      console.info(String(event.target));
    },
    onError(event: Event) {
      console.error(event);
    },
  });
  bench.run();
}
