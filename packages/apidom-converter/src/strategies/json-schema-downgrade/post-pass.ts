import {
  Element,
  ObjectElement,
  isArrayElement,
  isObjectElement,
  isStringElement,
  toValue,
} from '@swagger-api/apidom-core';
import { url } from '@swagger-api/apidom-reference';

import { elementAt, forEachElement } from './document.ts';
import { REF_SPLIT_META, forEachMappingRef, fragmentTokens, setStringValue } from './refs.ts';
import { forEachSchema, subschemaPositions, unmarkStash } from './walk.ts';
import type { DiscriminatorContext, TargetProfile } from './profile.ts';
import type { Warnings } from './warnings.ts';

const ORIGIN_META = 'ref-origin';
const SOURCE_META = 'conversion-source';

/**
 * Marks an inlined fragment with the document it comes from. The dereference's `ref-origin` names
 * the first document of a chain of references (`a.json` whose fragment is a `$ref` to `b.json`);
 * this mark is copied with the fragment and takes precedence.
 */
export const markFragmentSource = (element: Element, documentURI: string): void =>
  element.setMetaProperty(SOURCE_META, documentURI);

const originOf = (element: Element): string | undefined => {
  const origin = element.meta.get(SOURCE_META) ?? element.meta.get(ORIGIN_META);
  return isStringElement(origin) ? toValue(origin) : undefined;
};

/**
 * The dereference merges a Path Item's `$ref` target with the Path Item's own fields and marks
 * the merged item with the target's document. The own fields are marked here with the document
 * they come from, so that their references are not rebased as the target's.
 */
export const markPathItemFieldOrigins = (
  element: Element,
  documentURI: string,
  profile: TargetProfile,
): void =>
  forEachElement(element, (current) => {
    if (!profile.isPathItemElement(current) || !isStringElement(current.get('$ref'))) return;
    current.forEach((value: Element, key: Element) => {
      if (toValue(key) !== '$ref' && originOf(value) === undefined) {
        value.setMetaProperty(ORIGIN_META, documentURI);
      }
    });
  });

/**
 * Visits every element once, children after their parent, with the origin document URI in
 * effect (the nearest inlined fragment's `ref-origin`). Shared or circular elements are visited
 * once; `onCycle` is called when an element is reached again from inside itself.
 */
const traverse = (
  root: Element,
  entryURI: string,
  visit: (element: Element, origin: string) => void,
  onCycle: (element: Element) => void,
): void => {
  const onStack = new Set<Element>();
  const done = new Set<Element>();

  const walk = (element: Element, inheritedOrigin: string) => {
    if (onStack.has(element)) {
      onCycle(element);
      return;
    }
    if (done.has(element)) return;
    onStack.add(element);

    const origin = originOf(element) ?? inheritedOrigin;
    visit(element, origin);
    if (isObjectElement(element)) {
      element.forEach((value: Element) => walk(value, origin));
    } else if (isArrayElement(element)) {
      (element.content as Element[]).forEach((item) => walk(item, origin));
    }

    onStack.delete(element);
    done.add(element);
  };

  walk(root, entryURI);
};

const isRefracted = (element: Element, profile: TargetProfile): boolean =>
  profile.isSchemaElement(element) || profile.isReferenceElement(element);

/**
 * Calls `visit` for every object owned by `element` whose `$ref` is a reference: the element
 * itself when it is a reference, Schema or Path Item Object and, for a Schema Object, its subschemas the
 * dereference left unrefracted (circular replacements) and the schemas inside the converter's
 * `x-conversion-*` stashes. Data and extensions are never visited.
 */
const forEachRefOwner = (
  element: Element,
  profile: TargetProfile,
  visit: (owner: ObjectElement) => void,
): void => {
  if (isRefracted(element, profile) || profile.isPathItemElement(element)) {
    visit(element as ObjectElement);
  }
  if (!profile.isSchemaElement(element)) return;

  subschemaPositions(element, { stashes: true }).forEach((position) => {
    if (position.path[0] !== position.keyword) {
      forEachSchema(position.element, (schema) => {
        if (isObjectElement(schema)) visit(schema);
      });
    } else if (isObjectElement(position.element) && !isRefracted(position.element, profile)) {
      visit(position.element);
    }
  });
};

/**
 * Resolves a URI read from `origin` and, when it points into the entry document, makes it a
 * fragment again.
 */
const rebaseURI = (value: string, origin: string, entryURI: string): string => {
  const absolute = url.resolve(origin, value);
  return url.stripHash(absolute) === url.stripHash(entryURI) ? url.getHash(absolute) : absolute;
};

/**
 * Rebases URI values read from `origin`. An inlined fragment used in several places shares its
 * subtree between the copies, so every value is rebased once: `rebased` holds the values already
 * done.
 */
const createRebase = (entryURI: string, profile: TargetProfile) => {
  const rebased = new WeakSet<Element>();

  const rebaseValue = (value: Element, origin: string, replace: (uri: string) => Element): void => {
    if (!isStringElement(value) || rebased.has(value)) return;
    const uri = rebaseURI(toValue(value), origin, entryURI);
    rebased.add(uri === toValue(value) ? value : replace(uri));
  };

  const rebaseField = (element: ObjectElement, field: string, origin: string): void => {
    const value = element.get(field);
    if (!isStringElement(value)) return;
    rebaseValue(value, origin, (uri) => {
      setStringValue(value, uri);
      return value;
    });
  };

  return (element: Element, origin: string): void => {
    if (origin === entryURI) return;
    forEachRefOwner(element, profile, (owner) => {
      rebaseField(owner, '$ref', origin);
      forEachMappingRef(owner, (_value, replace, mappingValue) =>
        rebaseValue(mappingValue, origin, replace),
      );
    });
    profile.rebase?.(element, origin, {
      entryURI,
      rebased,
      rebaseField: (owner, field) => rebaseField(owner, field, origin),
    });
  };
};

const isExternal = (element: Element, entryURI: string): boolean => {
  const origin = originOf(element);
  return origin !== undefined && url.stripHash(origin) !== url.stripHash(entryURI);
};

/**
 * Whether a schema was inlined from another document: the schema itself, or, when the converter
 * moved its `$ref` into `allOf` together with its siblings, that `$ref`'s target.
 */
const isInlined = (element: Element, entryURI: string, seen: Set<Element> = new Set()): boolean => {
  if (isExternal(element, entryURI)) return true;
  if (seen.has(element) || !isObjectElement(element)) return false;
  seen.add(element);
  const allOf = element.get('allOf');
  return (
    toValue(element.meta.get(REF_SPLIT_META)) === true &&
    isArrayElement(allOf) &&
    (allOf.content as Element[]).some((item) => isInlined(item, entryURI, seen))
  );
};

const checkInheritedDiscriminator = (
  element: Element,
  entryURI: string,
  warnings: Warnings,
  profile: TargetProfile,
): void => {
  if (!profile.isSchemaElement(element)) return;
  const allOf = element.get('allOf');
  if (!isArrayElement(allOf)) return;
  (allOf.content as Element[]).forEach((parent) => {
    if (isObjectElement(parent) && parent.hasKey('discriminator') && isExternal(parent, entryURI)) {
      warnings.add(
        parent,
        'discriminator-inlined',
        'An external parent schema with "discriminator" was inlined into "allOf"; tools may no longer resolve the discriminator',
      );
    }
  });
};

const checkInternalRefs = (
  element: Element,
  api: Element,
  warnings: Warnings,
  profile: TargetProfile,
): void =>
  forEachRefOwner(element, profile, (owner) => {
    const check = (ref: string, source: Element) => {
      if (!ref.startsWith('#')) return;
      const tokens = fragmentTokens(ref.slice(1));
      if (tokens !== undefined && elementAt(api, tokens) !== undefined) return;
      warnings.add(source, 'unresolved-reference', `The reference "${ref}" does not resolve`);
    };
    const ref = owner.get('$ref');
    if (isStringElement(ref)) check(toValue(ref), ref);
    forEachMappingRef(owner, (value, _replace, mappingValue) => check(value, mappingValue));
  });

/**
 * Under `circular: 'ignore'` the dereference leaves a circular reference into another document as a
 * `$ref` to that document, marked with `ref-final`. The converter has not converted the target.
 */
const checkCircularRef = (element: Element, warnings: Warnings): void => {
  if (!isObjectElement(element) || toValue(element.meta.get('ref-final')) !== 'circular') return;
  const ref = element.get('$ref');
  if (!isStringElement(ref)) return;
  warnings.add(
    ref,
    'circular-reference',
    `The reference "${toValue(ref)}" is circular and points to the original document, which has not been converted`,
  );
};

export interface PostPassOptions {
  readonly entryURI: string;
  readonly targetMediaType: string;
  readonly circular: string;
}

/**
 * Finishes a converted document: rebases URIs that came with inlined content (`$ref`s, and the
 * target's own URIs through the profile), reports `discriminator`s broken by inlining (the
 * target's own checks through the profile), cycles left in memory and internal refs that don't
 * resolve, and lets the profile finish the document.
 */
const postPass = (
  api: Element,
  options: PostPassOptions,
  warnings: Warnings,
  profile: TargetProfile,
): void => {
  let hasCycle = false;
  const rebase = createRebase(options.entryURI, profile);
  const discriminatorContext: DiscriminatorContext = {
    isInlined: (element) => isInlined(element, options.entryURI),
  };

  traverse(
    api,
    options.entryURI,
    (element, origin) => {
      rebase(element, origin);
      if (profile.isSchemaElement(element) && element.hasKey('discriminator')) {
        profile.checkDiscriminator?.(element, discriminatorContext, warnings);
      }
      checkInheritedDiscriminator(element, options.entryURI, warnings, profile);
    },
    () => {
      hasCycle = true;
    },
  );

  traverse(
    api,
    options.entryURI,
    (element) => {
      checkInternalRefs(element, api, warnings, profile);
      if (options.circular === 'ignore') checkCircularRef(element, warnings);
      unmarkStash(element);
      element.meta.remove(SOURCE_META);
      element.meta.remove(REF_SPLIT_META);
    },
    () => {},
  );

  if (hasCycle && options.circular === 'ignore') {
    warnings.add(
      api,
      'circular-reference',
      'The converted document contains circular references and cannot be serialized as JSON or YAML; set dereference.circular to "replace" with a circularReplacer, or to "error"',
    );
  }

  profile.finish?.(api, options.targetMediaType);
};

export default postPass;
