import Node from '../../Node.ts';
import YamlAlias from '../nodes/YamlAlias.ts';
import YamlNode from '../nodes/YamlNode.ts';
import YamlScalar from '../nodes/YamlScalar.ts';
import YamlReferenceError from '../errors/YamlReferenceError.ts';
import { isAnchor } from '../nodes/predicates.ts';
import { YamlStyle, YamlStyleGroup } from '../nodes/YamlStyle.ts';

/**
 * Anchor registry entry. An entry without a node is an open anchor:
 * its node is still being built.
 * @public
 */
export interface AnchorEntry {
  node?: YamlNode;
}

/**
 * @public
 */
export interface ReferenceManagerOptions {
  /**
   * Maximum number of YAML AST nodes, including key-value pairs, comments and punctuation,
   * that alias expansion may add to a single YAML document. `-1` disables the limit.
   */
  readonly maxAliasExpansion?: number;
}

/**
 * Keeps track of anchors defined within a single YAML document and resolves aliases against them,
 * following YAML 1.2 (§3.2.2.2, §7.1): an alias refers to the most recent preceding anchor
 * with the same name.
 * @public
 */
class ReferenceManager {
  public static readonly defaultMaxAliasExpansion = 10000;

  public readonly maxAliasExpansion: number;

  protected readonly anchors: Map<string, AnchorEntry> = new Map();

  /**
   * Number of YAML AST nodes added by alias expansion so far.
   */
  protected expandedNodeCount = 0;

  protected isLimitExceeded = false;

  /**
   * Cached subtree sizes; nodes produced by alias resolution share the size of their anchored node.
   */
  protected readonly subtreeSizes: WeakMap<object, number> = new WeakMap();

  constructor({
    maxAliasExpansion = ReferenceManager.defaultMaxAliasExpansion,
  }: ReferenceManagerOptions = {}) {
    this.maxAliasExpansion = maxAliasExpansion;
  }

  /**
   * Strips the `&` (anchor) or `*` (alias) indicator from the name.
   */
  public static normalizeName(name: string): string {
    return name.replace(/^[&*]/, '');
  }

  /**
   * Marks an anchor as open: its node has been entered but is not finished yet.
   * An alias referring to an open anchor is recursive.
   *
   * Returns the registry entry of this declaration. Pass it to `addAnchor` to finish the anchor.
   */
  public openAnchor(name: string): AnchorEntry {
    const entry: AnchorEntry = {};

    this.anchors.set(ReferenceManager.normalizeName(name), entry);

    return entry;
  }

  /**
   * Registers the finished node under the name of its anchor.
   * A redefined anchor replaces the previous one.
   *
   * When the entry returned by `openAnchor` is given, only that declaration is completed:
   * if a nested anchor with the same name was declared in the meantime, it stays
   * the most recent one and aliases keep resolving to it.
   */
  public addAnchor(node: YamlNode, entry?: AnchorEntry): void {
    if (!isAnchor(node.anchor)) {
      throw new YamlReferenceError('Expected YAML anchor to be attached the the YAML AST node.', {
        node,
      });
    }

    if (entry !== undefined) {
      entry.node = node; // eslint-disable-line no-param-reassign
      return;
    }

    this.subtreeSize(node);

    this.anchors.set(ReferenceManager.normalizeName(node.anchor.name), { node });
  }

  /**
   * Resolves an alias to the node of the most recent preceding anchor with the same name.
   *
   * Returns a shallow clone of the anchored node positioned at the alias;
   * children are shared with the anchored node.
   * Throws YamlReferenceError when the alias is unresolved, recursive or when expanding it
   * would exceed the alias expansion limit. Once the limit is exceeded, every following alias
   * fails as well.
   */
  public resolveAlias(alias: YamlAlias): YamlNode {
    const aliasName = ReferenceManager.normalizeName(alias.content);
    const entry = this.anchors.get(aliasName);

    if (entry === undefined) {
      throw new YamlReferenceError(`Unresolved alias "*${aliasName}"`, {
        reason: 'unresolved',
        aliasName,
        node: alias,
      });
    }

    if (entry.node === undefined) {
      throw new YamlReferenceError(`Recursive alias "*${aliasName}"`, {
        reason: 'recursive',
        aliasName,
        node: alias,
      });
    }

    const size = this.subtreeSize(entry.node);
    if (
      this.isLimitExceeded ||
      (this.maxAliasExpansion !== -1 && this.expandedNodeCount + size > this.maxAliasExpansion)
    ) {
      this.isLimitExceeded = true;
      throw new YamlReferenceError(
        `Alias expansion limit of ${this.maxAliasExpansion} nodes exceeded`,
        {
          reason: 'limit',
          aliasName,
          node: alias,
        },
      );
    }
    this.expandedNodeCount += size;

    const resolved = entry.node.clone() as YamlNode;
    this.subtreeSizes.set(resolved, size);
    resolved.startPositionRow = alias.startPositionRow;
    resolved.startPositionColumn = alias.startPositionColumn;
    resolved.startIndex = alias.startIndex;
    resolved.endPositionRow = alias.endPositionRow;
    resolved.endPositionColumn = alias.endPositionColumn;
    resolved.endIndex = alias.endIndex;

    return resolved;
  }

  /**
   * Forgets all registered anchors; anchors are scoped to a single YAML document.
   */
  public reset(): void {
    this.anchors.clear();
    this.expandedNodeCount = 0;
    this.isLimitExceeded = false;
  }

  /**
   * Number of YAML AST nodes within the subtree, the node included.
   * Non-semantic nodes such as comments count too: they are traversed again for every alias.
   */
  protected subtreeSize(node: Node): number {
    const cached = this.subtreeSizes.get(node);
    if (cached !== undefined) return cached;

    let size = 1;
    for (const child of node.children) {
      if (child instanceof Node) {
        size += this.subtreeSize(child);
      }
    }
    this.subtreeSizes.set(node, size);

    return size;
  }

  /**
   * Creates a plain scalar holding the alias text, positioned at the alias.
   */
  public static aliasToScalar(alias: YamlAlias): YamlScalar {
    return new YamlScalar({
      content: alias.content,
      style: YamlStyle.Plain,
      styleGroup: YamlStyleGroup.Flow,
      startPositionRow: alias.startPositionRow,
      startPositionColumn: alias.startPositionColumn,
      startIndex: alias.startIndex,
      endPositionRow: alias.endPositionRow,
      endPositionColumn: alias.endPositionColumn,
      endIndex: alias.endIndex,
    });
  }
}

export default ReferenceManager;
