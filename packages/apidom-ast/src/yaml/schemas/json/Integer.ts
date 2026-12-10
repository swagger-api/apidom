import Tag from '../Tag.ts';

/* eslint-disable class-methods-use-this */
class Integer extends Tag {
  public static readonly uri: string = 'tag:yaml.org,2002:int';

  public test(node: any): boolean {
    return /^-?(0|[1-9][0-9]*)$/.test(node.content);
  }

  public resolve(node: any): any {
    const number = Number(node.content);
    // integers outside the safe integer range are kept as bigint to avoid precision loss
    const content = Number.isSafeInteger(number) ? number : BigInt(node.content);
    const nodeClone = node.clone();

    nodeClone.content = content;

    return nodeClone;
  }
}
/* eslint-enable class-methods-use-this */

export default Integer;
