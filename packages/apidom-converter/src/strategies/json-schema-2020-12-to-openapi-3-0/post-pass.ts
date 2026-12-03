import { Element, isObjectElement, isStringElement, toValue } from '@swagger-api/apidom-core';
import {
  isExampleElement,
  isLinkElement,
  isServerElement,
} from '@swagger-api/apidom-ns-openapi-3-0';
import { url } from '@swagger-api/apidom-reference';

import { setStringValue } from '../json-schema-downgrade/refs.ts';
import type { RebaseContext } from '../json-schema-downgrade/profile.ts';

const SERVER_VARIABLE = /\{[^}]*\}/g;
const VARIABLE_PLACEHOLDER = /__apidom_variable_(\d+)__/g;

/**
 * Splits an absolute URL or file system path into its host (empty for a path), its path and its
 * query and fragment, or returns `undefined` when it is neither.
 */
const splitHost = (uri: string): { host: string; path: string; suffix: string } | undefined => {
  if (uri.startsWith('/')) return { host: '', path: uri, suffix: '' };
  try {
    const parsed = new URL(uri);
    return {
      host: `${parsed.protocol}//${parsed.host}`,
      path: parsed.pathname,
      suffix: `${parsed.search}${parsed.hash}`,
    };
  } catch {
    return undefined;
  }
};

/**
 * The path of `target` relative to the directory of `base`, both absolute paths.
 */
const relativePath = (base: string, target: string): string => {
  const from = base.split('/').slice(0, -1);
  const to = target.split('/');
  let common = 0;
  while (common < from.length && common < to.length - 1 && from[common] === to[common]) {
    common += 1;
  }
  const rest = to.slice(common).join('/');
  return from.length === common ? `./${rest}` : `${'../'.repeat(from.length - common)}${rest}`;
};

/**
 * Rebases a Server Object URL read from `origin`: a relative URL, including an empty one, is
 * relative to the document containing the Server Object (OpenAPI 3.0.4). It stays relative when it
 * is on the entry document's host. Absolute and protocol-relative URLs and URLs starting with a
 * server variable are kept; server variables in the rest of the URL are kept as they are.
 */
export const rebaseServerURL = (value: string, origin: string, entryURI: string): string => {
  // absolute, protocol-relative (`//host/...`) or starting with a variable (`{scheme}://...`)
  if (value.startsWith('//') || value.startsWith('{') || url.getProtocol(value) !== undefined) {
    return value;
  }

  const variables: string[] = [];
  const masked = value.replace(SERVER_VARIABLE, (variable) => {
    variables.push(variable);
    return `__apidom_variable_${variables.length - 1}__`;
  });
  const target = splitHost(url.resolve(origin, masked));
  const entry = splitHost(entryURI);
  if (target === undefined || entry === undefined) return value;

  let rebased: string;
  if (target.host !== entry.host) {
    rebased = `${target.host}${target.path}`;
  } else if (value.startsWith('/')) {
    rebased = target.path;
  } else {
    rebased = relativePath(entry.path, target.path);
  }
  rebased += target.suffix;
  return rebased.replace(VARIABLE_PLACEHOLDER, (_match, index) => variables[Number(index)]);
};

/**
 * Rebases the URIs of OpenAPI 3.0 objects other than `$ref`s that came with inlined content:
 * Example `externalValue`, Link `operationRef` and Server `url`.
 */
export const rebaseOpenAPI30URIs = (
  element: Element,
  origin: string,
  { entryURI, rebaseField, rebased }: RebaseContext,
): void => {
  if (isExampleElement(element)) rebaseField(element, 'externalValue');
  if (isLinkElement(element)) rebaseField(element, 'operationRef');
  if (isServerElement(element)) {
    const value = element.get('url');
    if (isStringElement(value) && !rebased.has(value)) {
      setStringValue(value, rebaseServerURL(toValue(value), origin, entryURI));
      rebased.add(value);
    }
  }
};

/**
 * Sets `openapi` to the version of the target media type.
 */
export const setOpenAPIVersion = (api: Element, targetMediaType: string): void => {
  const version = /version=([0-9.]+)/.exec(targetMediaType)?.[1];
  const openapi = isObjectElement(api) ? api.get('openapi') : undefined;
  if (version !== undefined && isStringElement(openapi)) {
    // changed in place, so that the element keeps its OpenAPI type
    (openapi.content as unknown as string) = version;
  }
};
