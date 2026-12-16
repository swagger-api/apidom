import { Element } from 'minim';

import { serializeExact } from './value/index.ts';
import { stringify } from '../bigint-json.ts';

/**
 * @public
 */
const serializer = (
  element: Element,
  replacer?: (this: any, key: string, value: any) => any,
  space?: string | number,
): string => stringify(serializeExact(element), replacer, space);

export default serializer;
