const INTEGER_LITERAL_RE = /^-?[0-9]+$/;

/**
 * Converts a number literal into a JavaScript value without losing precision.
 *
 * Integer literals outside the safe integer range are returned as a `bigint`.
 * Everything else is converted with `Number`.
 * @public
 */
const parseNumberLiteral = (text: string): number | bigint => {
  const number = Number(text);

  if (!Number.isSafeInteger(number) && INTEGER_LITERAL_RE.test(text)) {
    return BigInt(text);
  }

  return number;
};

export default parseNumberLiteral;
