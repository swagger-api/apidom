import parseNumberLiteral from '../number-literal.ts';

type Replacer = (this: any, key: string, value: any) => any;
type Reviver = (this: any, key: string, value: any) => any;

const createReplacer = (
  replacer: Replacer | undefined,
  encodeBigInt: (value: bigint) => unknown,
): Replacer =>
  function bigIntReplacer(this: any, key: string, value: any) {
    const replaced = typeof replacer === 'function' ? replacer.call(this, key, value) : value;
    return typeof replaced === 'bigint' ? encodeBigInt(replaced) : replaced;
  };

/**
 * `JSON.stringify` that serializes `bigint` values as JSON numbers.
 *
 * Uses `JSON.rawJSON` when the runtime supports it, and placeholder tokens otherwise.
 */
export const stringify = (value: unknown, replacer?: Replacer, space?: string | number): string => {
  const { rawJSON } = JSON as unknown as { rawJSON?: (text: string) => unknown };

  if (typeof rawJSON === 'function') {
    return JSON.stringify(
      value,
      createReplacer(replacer, (bigint) => rawJSON(bigint.toString())),
      space,
    );
  }

  const token = `__apidom_bigint_${Math.random().toString(36).slice(2)}__`;
  const placeholderRe = new RegExp(`"${token}(-?[0-9]+)${token}"`, 'g');
  const json = JSON.stringify(
    value,
    createReplacer(replacer, (bigint) => `${token}${bigint.toString()}${token}`),
    space,
  );

  return typeof json === 'string' ? json.replace(placeholderRe, '$1') : json;
};

/**
 * `JSON.parse` that keeps integers outside the safe integer range as `bigint`.
 *
 * Relies on the reviver `context.source` argument; without it, numbers are parsed as usual.
 */
export const parse = (text: string): any => {
  const reviver = (_key: string, value: any, context?: { source?: string }) => {
    if (
      typeof value === 'number' &&
      !Number.isSafeInteger(value) &&
      typeof context?.source === 'string'
    ) {
      return parseNumberLiteral(context.source);
    }
    return value;
  };

  return JSON.parse(text, reviver as Reviver);
};
