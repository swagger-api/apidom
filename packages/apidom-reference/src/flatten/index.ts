import { isEmpty } from 'ramda';
import {
  Element,
  ParseResultElement,
  cloneDeep,
  isParseResultElement,
} from '@swagger-api/apidom-core';

import File from '../File.ts';
import * as plugins from '../util/plugins.ts';
import UnmatchedFlattenStrategyError from '../errors/UnmatchedFlattenStrategyError.ts';
import FlattenError from '../errors/FlattenError.ts';
import parse from '../parse/index.ts';
import { merge as mergeOptions } from '../options/util.ts';
import * as url from '../util/url.ts';
import type { ReferenceOptions } from '../options/index.ts';
import { withoutFlattenPlugin } from './util.ts';

const flattenFile = async (file: File, options: ReferenceOptions): Promise<ParseResultElement> => {
  const flattenStrategies = await plugins.filter(
    'canFlatten',
    [file, options],
    options.flatten?.strategies ?? [],
  );

  // we couldn't find any flatten strategy for this File
  if (isEmpty(flattenStrategies)) {
    throw new UnmatchedFlattenStrategyError(file.uri);
  }

  try {
    const { result } = await plugins.run('flatten', [file, options], flattenStrategies);
    return result;
  } catch (error: any) {
    throw new FlattenError(`Error while flattening file "${file.uri}"`, { cause: error });
  }
};

/**
 * Flattens ApiDOM: inlines its external references, then moves its inline schemas to named
 * definitions. The given element is not changed.
 */
export const flattenApiDOM = async <T extends Element>(
  element: T,
  options: ReferenceOptions,
): Promise<T> => {
  const elementClone = cloneDeep(element);
  let parseResult = elementClone as unknown as ParseResultElement;
  const surrogateWrapping = !isParseResultElement(elementClone);

  // wrap element into parse result
  if (surrogateWrapping) {
    elementClone.classes.push('result');
    parseResult = new ParseResultElement([elementClone]);
  }

  const file = new File({
    uri: options.resolve.baseURI,
    parseResult,
    mediaType: options.parse.mediaType,
  });
  const result = await flattenFile(file, withoutFlattenPlugin(options));

  // unwrap the element from ParseResult assuming first element is the actual result
  return (surrogateWrapping ? result.get(0) : result) as T;
};

/**
 * Flattens a file: inlines its external references, then moves its inline schemas to named
 * definitions.
 */
const flatten = async (uri: string, options: ReferenceOptions): Promise<ParseResultElement> => {
  const sanitizedURI = url.sanitize(uri);
  const mergedOptions = withoutFlattenPlugin(
    mergeOptions(options, { resolve: { baseURI: sanitizedURI } }),
  );
  const parseResult = await parse(uri, mergedOptions);
  const file = new File({
    uri: mergedOptions.resolve.baseURI,
    parseResult,
    mediaType: mergedOptions.parse.mediaType,
  });

  return flattenFile(file, mergedOptions);
};

export default flatten;
