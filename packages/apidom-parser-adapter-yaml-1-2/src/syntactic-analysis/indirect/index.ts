import { Tree as NodeTree } from 'tree-sitter';
import { Tree as WebTree } from 'web-tree-sitter';
import { AnnotationElement, ParseResultElement } from '@swagger-api/apidom-core';
import { visit, YamlJsonSchema as JsonSchema, YamlReferenceManager } from '@swagger-api/apidom-ast';

import CstVisitor, { keyMap as cstKeyMap, isNode as isCstNode } from './visitors/CstVisitor.ts';
import YamlAstVisitor, {
  keyMap as astKeyMap,
  isNode as isAstNode,
  getNodeType as getAstNodeType,
} from './visitors/YamlAstVisitor.ts';
import TreeCursorIterator from '../TreeCursorIterator.ts';

/**
 * @public
 */
export type Tree = WebTree | NodeTree;

/**
 * @public
 */
export interface SyntacticAnalysisOptions {
  sourceMap?: boolean;
  /**
   * Maximum number of YAML AST nodes that alias expansion may add to a document; `-1` disables the limit.
   * Defaults to 10 000.
   */
  maxAliasExpansion?: number;
}

/**
 * This version of syntactic analysis does following transformations:
 *   `TreeSitter CST -> YAML AST -> ApiDOM`
 * Two traversals passes are needed to get from CST to ApiDOM.
 * @public
 */
const analyze = (
  cst: Tree,
  { sourceMap = false, maxAliasExpansion }: SyntacticAnalysisOptions = {},
): ParseResultElement => {
  const cursor = cst.walk();
  const iterator = new TreeCursorIterator(cursor);
  const [rootNode] = Array.from(iterator);
  const cstVisitor = new CstVisitor();
  const astVisitor = new YamlAstVisitor();
  const schema = new JsonSchema();
  const referenceManager = new YamlReferenceManager({ maxAliasExpansion });
  const annotations: AnnotationElement[] = [];

  const yamlAst = visit(rootNode, cstVisitor, {
    // @ts-ignore
    keyMap: cstKeyMap,
    // nodes produced by alias resolution are finished YAML AST nodes; they're not traversed again
    nodePredicate: (node: unknown) => isCstNode(node) && !cstVisitor.isAliasExpansion(node),
    state: {
      schema,
      sourceMap,
      referenceManager,
      annotations,
    },
  });

  // annotations from building the YAML AST are emitted together with the rest of annotations
  // spreading into push() would exceed the engine's argument limit for large annotation counts
  annotations.forEach((annotation) => astVisitor.annotations.push(annotation));

  return visit(yamlAst.rootNode, astVisitor, {
    // @ts-ignore
    keyMap: astKeyMap,
    nodeTypeGetter: getAstNodeType,
    nodePredicate: isAstNode,
    state: {
      sourceMap,
    },
  });
};

export default analyze;
