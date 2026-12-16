import { ParseResultElement } from '@swagger-api/apidom-core';
import { Tree as WebTree } from 'web-tree-sitter';

import lexicalAnalysis from './lexical-analysis/browser.ts';
import syntacticAnalysis from './syntactic-analysis/index.ts';

export { mediaTypes, namespace } from './adapter.ts';
export type { YamlMediaTypes } from './media-types.ts';
export type { Tree, SyntacticAnalysisOptions } from './syntactic-analysis/index.ts';
export { lexicalAnalysis, syntacticAnalysis };

/**
 * @public
 */
export const detect = async (source: string): Promise<boolean> => {
  let cst: WebTree | null = null;

  try {
    cst = await lexicalAnalysis(source);

    return !cst.rootNode.isError;
  } catch {
    return false;
  } finally {
    if (cst !== null) {
      cst.delete();
    }
  }
};

/**
 * @public
 */
export interface ParseFunctionOptions {
  sourceMap?: boolean;
  /**
   * Maximum number of YAML AST nodes, including key-value pairs, comments and punctuation,
   * that alias expansion may add to a document. Aliases over the limit are kept as their text and reported. `-1` disables the limit.
   * @defaultValue 10000
   */
  maxAliasExpansion?: number;
}

/**
 * @public
 */
export type ParseFunction = (
  source: string,
  options?: ParseFunctionOptions,
) => Promise<ParseResultElement>;

/**
 * @public
 */
export const parse: ParseFunction = async (
  source,
  { sourceMap = false, maxAliasExpansion } = {},
) => {
  let cst: WebTree | null = null;

  try {
    cst = await lexicalAnalysis(source);
    return syntacticAnalysis(cst, { sourceMap, maxAliasExpansion });
  } finally {
    if (cst !== null) {
      cst.delete();
    }
  }
};
