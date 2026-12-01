import { ParseResultElement } from '@swagger-api/apidom-core';

import File from '../../File.ts';
import type { ReferenceOptions } from '../../options/index.ts';

/**
 * @public
 */
export interface FlattenStrategyOptions {
  readonly name: string;
}

/**
 * @public
 */
abstract class FlattenStrategy {
  public readonly name: string;

  constructor({ name }: FlattenStrategyOptions) {
    this.name = name;
  }

  abstract canFlatten(file: File, options: ReferenceOptions): boolean;
  abstract flatten(file: File, options: ReferenceOptions): Promise<ParseResultElement>;
}

export default FlattenStrategy;
