import {
  Element,
  cloneDeep,
  isBooleanElement,
  isObjectElement,
  isStringElement,
} from '@swagger-api/apidom-core';

import applyValueRules, { booleanSchemaToObject, convertBooleanSubschemas } from './value-rules.ts';
import applyStructureRules, { ensureArrayItems } from './structure-rules.ts';
import { IdentifierIndex, rewriteIdentifierRefs, splitRefSiblings } from './refs.ts';
import { walkSchemas } from './walk.ts';
import type { TargetProfile } from './profile.ts';
import type { Warnings } from './warnings.ts';

export { default as needsDowngrade } from './detect.ts';
export { defineProfile } from './profile.ts';
export type { RebaseContext, TargetProfile, TargetProfileDefinition } from './profile.ts';
export { createWarnings } from './warnings.ts';
export type { Warnings } from './warnings.ts';
export {
  REF_SPLIT_META,
  buildIdentifierIndex,
  baseURIAt,
  rewriteIdentifierRefs,
  setStringValue,
} from './refs.ts';
export type { IdentifierIndex } from './refs.ts';

/**
 * Where the schema lives, so `$ref`s to `$anchor`s and `$id`s of its document can be rewritten
 * into JSON Pointers.
 */
export interface DowngradeLocation {
  readonly documentURI: string;
  readonly baseURI: string;
  readonly index: IdentifierIndex;
}

/**
 * Converts one schema (generic, OpenAPI or JSON Schema element) into a Schema Object of the
 * target, or into the target's schema reference when only a `$ref` is left, so that the
 * dereference follows it. The input is not mutated.
 */
const downgradeSchema = (
  schema: Element,
  warnings: Warnings,
  profile: TargetProfile,
  location?: DowngradeLocation,
): Element => {
  const copy = cloneDeep(schema);
  const root = isBooleanElement(copy) ? booleanSchemaToObject(copy, profile) : copy;

  if (location !== undefined) {
    rewriteIdentifierRefs(root, location.baseURI, location.documentURI, location.index, warnings);
  }

  walkSchemas(root, (node) => {
    if (!isObjectElement(node)) return;
    convertBooleanSubschemas(node, profile);
    applyStructureRules(node, warnings, profile);
    applyValueRules(node, warnings, profile);
    splitRefSiblings(node, profile);
  });
  // after the rules, so that it also reaches the branches they create
  walkSchemas(root, (node) => {
    if (isObjectElement(node)) ensureArrayItems(node);
  });

  if (isObjectElement(root) && root.length === 1 && isStringElement(root.get('$ref'))) {
    const reference = profile.toSchemaReferenceElement(root);
    reference.setMetaProperty('referenced-element', 'schema');
    return reference;
  }

  return profile.toSchemaElement(root);
};

export default downgradeSchema;
