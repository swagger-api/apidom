import {
  Element,
  isElement,
  isObjectElement,
  isRefElement,
  toValue,
} from '@swagger-api/apidom-core';

import * as url from '../util/url.ts';
import type Reference from '../Reference.ts';
import type { ReferenceOptions } from '../options/index.ts';

/**
 * @public
 */
// eslint-disable-next-line import/prefer-default-export
export class AncestorLineage<T extends Element> extends Array<Set<T>> {
  includesCycle(element: T) {
    return this.filter((ancestors) => ancestors.has(element)).length > 1;
  }

  includes(searchElement: Set<T> | T, fromIndex?: number): boolean {
    if (searchElement instanceof Set) {
      return super.includes(searchElement, fromIndex);
    }
    return this.some((ancestors) => ancestors.has(searchElement));
  }

  findItem(predicate: (item: T) => boolean): T | undefined {
    for (const set of this) {
      for (const item of set) {
        if (isElement(item) && predicate(item)) {
          return item;
        }
      }
    }
    return undefined;
  }
}

/**
 * Whether the reference is the entry document of its reference set.
 * @public
 */
export const isEntryDocument = (reference: Reference): boolean =>
  url.stripHash(reference.uri) === url.stripHash(reference.refSet!.rootRef!.uri);

/**
 * Whether references in the schema are resolved against an `$id`, its own or an enclosing one.
 * @public
 */
export const hasSchemaBaseURI = (element: Element): boolean =>
  toValue(element.meta.get('ancestorsSchemaIdentifiers'))?.length > 0;

/**
 * With `resolve.internal: false`, a circular reference which starts or ends outside the entry
 * document cannot be inlined, nor kept as written: it would dangle in the result. Returns the
 * URI to write in its place, or `undefined` when the reference needs no rewriting.
 *
 * The URI is absolute, unless the target is in the entry document and neither the reference nor
 * the place it ends up in has a base URI of its own (`$id`), in which case the fragment is enough.
 * @public
 */
export const toCircularReferenceURI = (
  current: Reference,
  target: Reference,
  targetURI: string,
  hasBaseURI = false,
): string | undefined => {
  if (isEntryDocument(current) && isEntryDocument(target)) return undefined;

  const isEntryTarget = url.stripHash(targetURI) === url.stripHash(current.refSet!.rootRef!.uri);

  return isEntryTarget && !hasBaseURI ? url.getHash(targetURI) : targetURI;
};

/**
 * Why `resolve.internal: false` leaves a reference in the result: `kept` as written, or a
 * `circular` one, rewritten.
 * @public
 */
export type FinalReferenceReason = 'kept' | 'circular';

/**
 * Marks a reference which `resolve.internal: false` leaves in the result. Resolving it again,
 * possibly against another document, would give a wrong or circular result. Copies of the element
 * keep the mark in `meta`.
 * @public
 */
export const markFinalReference = (element: Element, reason: FinalReferenceReason): void => {
  element.setMetaProperty('ref-final', reason);
};

/**
 * Whether a marked reference has to stay as it is. A `kept` one is resolved by a later pass with
 * `resolve.internal: true`; a `circular` one never, as that would make the result circular.
 * @public
 */
export const isFinalReference = (element: Element, options: ReferenceOptions): boolean => {
  const reason = element.meta.get('ref-final');

  return reason !== undefined && (!options.resolve.internal || toValue(reason) === 'circular');
};

/**
 * Marks what `circularReplacer` returned for a rewritten circular reference, when it still is that
 * reference, so that a later pass doesn't follow it.
 * @public
 */
export const markCircularReplacement = <T>(replacement: T, circularURI?: string): T => {
  if (circularURI === undefined || !isElement(replacement)) return replacement;

  let replacementURI: unknown;
  if (isRefElement(replacement)) {
    replacementURI = toValue(replacement);
  } else if (isObjectElement(replacement)) {
    replacementURI = toValue(replacement.get('$ref'));
  }

  if (replacementURI === circularURI) {
    markFinalReference(replacement, 'circular');
  }

  return replacement;
};
