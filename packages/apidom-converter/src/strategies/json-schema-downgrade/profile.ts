import type { Element, ObjectElement } from '@swagger-api/apidom-core';

import {
  DROPPED_KEYWORDS,
  IDENTIFIER_KEYWORDS,
  MOVED_KEYWORDS,
  RULE_KEYWORDS,
  isExtensionKeyword,
} from './keywords.ts';
import type { Warnings } from './warnings.ts';

/**
 * Context given to a target's own rebasing of URIs that came with inlined content.
 */
export interface RebaseContext {
  readonly entryURI: string;
  /** Rebases the string field `field` of `owner` once, as a `$ref` is rebased. */
  readonly rebaseField: (owner: ObjectElement, field: string) => void;
  /** String elements already rebased; an inlined fragment shares its subtree between copies. */
  readonly rebased: WeakSet<Element>;
}

/**
 * Context given to a target's own checks of a converted schema's `discriminator`.
 */
export interface DiscriminatorContext {
  /**
   * Whether a schema was inlined from another document: the schema itself, or, when the converter
   * moved its `$ref` into `allOf` together with its siblings, that `$ref`'s target.
   */
  readonly isInlined: (element: Element) => boolean;
}

/**
 * What the shared JSON Schema downgrade needs to know about the target specification. Everything
 * that differs between targets (OpenAPI 3.0, OpenAPI 2.0) is here; the rules, the reference
 * handling and the passes are shared.
 */
export interface TargetProfileDefinition {
  /** Name used in warning messages, e.g. `OpenAPI 3.0`. */
  readonly name: string;
  /** The root field that marks a document of the target's specification (`openapi`, `swagger`). */
  readonly versionField: string;
  /** The fields of the target's Schema Object (and `$ref`); any other field that is not `x-` is unknown. */
  readonly schemaFields: ReadonlySet<string>;
  /** Annotations and target keywords that stay on a schema when its `$ref` moves into `allOf`. */
  readonly annotationKeywords: ReadonlySet<string>;
  /** The keyword that lets `type` accept `null` (it moves together with `type`). */
  readonly nullableKeyword: string;
  /** JSON Schema keywords the target lacks that are removed, besides the common ones. */
  readonly droppedKeywords: readonly string[];
  /**
   * Whether the target has `anyOf`, `oneOf` and `not`. Without them, these keywords move to
   * `x-conversion-*`, and so do conditionals and dependencies instead of being folded into them.
   */
  readonly hasApplicators: boolean;
  /**
   * Whether a schema with `discriminator` keeps its validation keywords when its `$ref` moves into
   * `allOf`. OpenAPI 2.0 requires the discriminator property to be defined and required in the
   * schema that has the `discriminator`, not in one of its `allOf` items.
   */
  readonly keepRefSiblingsWithDiscriminator: boolean;
  /** Makes a schema accept no value, keeping its other keywords. */
  readonly rejectAll: (schema: ObjectElement) => void;
  /** Gives a schema without `type` the form that accepts only `null`. */
  readonly setNullOnly: (schema: ObjectElement) => void;
  /** Lets a schema with a single `type` also accept `null`. */
  readonly setNullable: (schema: ObjectElement, warnings: Warnings) => void;
  /**
   * Replaces a `type` list of several types (besides `null`). Returns the schemas created, which
   * still need the value rules.
   */
  readonly splitTypes: (
    schema: ObjectElement,
    types: string[],
    nullable: boolean,
    warnings: Warnings,
  ) => ObjectElement[];
  /** Refracts a converted schema into the target's Schema Object. */
  readonly toSchemaElement: (element: Element) => Element;
  /** Refracts a converted schema that is only a `$ref` into the target's schema reference. */
  readonly toSchemaReferenceElement: (element: Element) => Element;
  /** Whether an element is a Schema Object of the target namespace. */
  readonly isSchemaElement: (element: unknown) => element is ObjectElement;
  /** Whether an element is a refracted reference (Reference Object, JSON Reference) of the target. */
  readonly isReferenceElement: (element: unknown) => element is ObjectElement;
  /** Whether an element is a Path Item Object of the target. */
  readonly isPathItemElement: (element: unknown) => element is ObjectElement;
  /** Refracts a fragment as the target element of `elementType` (`parameter`, `pathItem`, …). */
  readonly refract: (elementType: string, element: Element) => Element;
  /** JSON Pointer tokens of every outermost schema in a target element tree. */
  readonly findSchemaPositions: (element: Element) => string[][];
  /** Rebases target-specific URIs (other than `$ref`s) of an element read from `origin`. */
  readonly rebase?: (element: Element, origin: string, context: RebaseContext) => void;
  /** Reports target-specific problems of the `discriminator` of a converted Schema Object. */
  readonly checkDiscriminator?: (
    schema: ObjectElement,
    context: DiscriminatorContext,
    warnings: Warnings,
  ) => void;
  /** Last changes to the converted document, e.g. its version field. */
  readonly finish?: (api: Element, targetMediaType: string) => void;
}

export interface TargetProfile extends TargetProfileDefinition {
  /** Every keyword removed with a `dropped-keyword` warning. */
  readonly removedKeywords: readonly string[];
  /** Keywords that, on their own, mark a schema as needing conversion. */
  readonly triggerKeywords: ReadonlySet<string>;
  /** Whether a keyword is neither a field of the target's Schema Object nor an extension. */
  readonly isUnknownKeyword: (keyword: string) => boolean;
}

export const APPLICATOR_KEYWORDS = ['anyOf', 'oneOf', 'not'] as const;

export const defineProfile = (definition: TargetProfileDefinition): TargetProfile => {
  const removedKeywords = [...DROPPED_KEYWORDS, ...definition.droppedKeywords];
  return {
    ...definition,
    removedKeywords,
    triggerKeywords: new Set<string>([
      ...removedKeywords,
      ...IDENTIFIER_KEYWORDS,
      ...MOVED_KEYWORDS,
      ...RULE_KEYWORDS,
      ...(definition.hasApplicators ? [] : APPLICATOR_KEYWORDS),
    ]),
    isUnknownKeyword: (keyword) =>
      !definition.schemaFields.has(keyword) && !isExtensionKeyword(keyword),
  };
};
