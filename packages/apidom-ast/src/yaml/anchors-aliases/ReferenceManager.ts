import YamlAlias from '../nodes/YamlAlias.ts';
import YamlNode from '../nodes/YamlNode.ts';
import YamlScalar from '../nodes/YamlScalar.ts';
import YamlReferenceError from '../errors/YamlReferenceError.ts';
import { isAnchor } from '../nodes/predicates.ts';
import { YamlStyle, YamlStyleGroup } from '../nodes/YamlStyle.ts';

/**
 * Keeps track of anchors defined within a single YAML document and resolves aliases against them.
 * @public
 */
class ReferenceManager {
  protected readonly anchors: Map<string, YamlNode> = new Map();

  /**
   * Strips the `&` (anchor) or `*` (alias) indicator from the name.
   */
  public static normalizeName(name: string): string {
    return name.replace(/^[&*]/, '');
  }

  /**
   * Registers the finished node under the name of its anchor.
   * A redefined anchor replaces the previous one.
   */
  public addAnchor(node: YamlNode): void {
    if (!isAnchor(node.anchor)) {
      throw new YamlReferenceError('Expected YAML anchor to be attached the the YAML AST node.', {
        node,
      });
    }

    this.anchors.set(ReferenceManager.normalizeName(node.anchor.name), node);
  }

  /**
   * Resolves an alias against the anchors registered so far.
   * Throws YamlReferenceError when no anchor with the alias name has been registered.
   */
  public resolveAlias(alias: YamlAlias): YamlScalar {
    const aliasName = ReferenceManager.normalizeName(alias.content);

    if (!this.anchors.has(aliasName)) {
      throw new YamlReferenceError(`Unresolved alias "*${aliasName}"`, {
        reason: 'unresolved',
        aliasName,
        node: alias,
      });
    }

    return ReferenceManager.aliasToScalar(alias);
  }

  /**
   * Forgets all registered anchors; anchors are scoped to a single YAML document.
   */
  public reset(): void {
    this.anchors.clear();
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
