import { propEq } from 'ramda';
import {
  Element,
  RefElement,
  isPrimitiveElement,
  isStringElement,
  isMemberElement,
  isElement,
  isObjectElement,
  IdentityManager,
  visit,
  cloneShallow,
  cloneDeep,
  toValue,
  Namespace,
  ObjectElement,
} from '@swagger-api/apidom-core';
import { ApiDOMError } from '@swagger-api/apidom-error';
import { evaluate, URIFragmentIdentifier } from '@swagger-api/apidom-json-pointer/modern';
import {
  getNodeType,
  isReferenceElement,
  isJSONReferenceElement,
  isPathItemElement,
  isReferenceLikeElement,
  isJSONReferenceLikeElement,
  keyMap,
  ReferenceElement,
  PathItemElement,
  JSONReferenceElement,
  SwaggerElement,
} from '@swagger-api/apidom-ns-openapi-2';

import MaximumDereferenceDepthError from '../../../errors/MaximumDereferenceDepthError.ts';
import MaximumResolveDepthError from '../../../errors/MaximumResolveDepthError.ts';
import {
  AncestorLineage,
  isEntryDocument,
  toCircularReferenceURI,
  markCircularReplacement,
  markFinalReference,
  isFinalReference,
} from '../../util.ts';
import * as url from '../../../util/url.ts';
import parse from '../../../parse/index.ts';
import Reference from '../../../Reference.ts';
import ReferenceSet from '../../../ReferenceSet.ts';
import type { ReferenceOptions } from '../../../options/index.ts';

// @ts-ignore
const visitAsync = visit[Symbol.for('nodejs.util.promisify.custom')];

// initialize element identity manager
const identityManager = new IdentityManager();

/**
 * Custom mutation replacer.
 * @public
 */
export const mutationReplacer = (
  newElement: Element,
  oldElement: Element,
  key: string | number,
  parent: Element | undefined,
) => {
  if (isMemberElement(parent)) {
    parent.value = newElement; // eslint-disable-line no-param-reassign
  } else if (Array.isArray(parent)) {
    parent[key] = newElement; // eslint-disable-line no-param-reassign
  }
};

/**
 * Input of the `strategyOpts['openapi-2'].fragmentTransformer` option.
 * @public
 */
export interface FragmentTransformerInput {
  /** The referenced fragment, as found in its document (generic or semantic ApiDOM). */
  readonly fragment: Element;
  /** The root element of the document that contains the fragment. */
  readonly document: Element;
  /** The resolved URI of the reference, including its fragment. */
  readonly uri: string;
  /** The OpenAPI 2.0 element type the fragment is referenced as (e.g. `schema`, `parameter`, `pathItem`). */
  readonly referencedElementType: string;
}

/**
 * Transforms a referenced fragment before it is refracted and transcluded.
 * Returning a generic element lets the dereference refract it as `referencedElementType`.
 * @public
 */
export type FragmentTransformer = (input: FragmentTransformerInput) => Element | Promise<Element>;

/**
 * @public
 */
export interface OpenAPI2DereferenceVisitorOptions {
  readonly namespace: Namespace;
  readonly reference: Reference;
  readonly options: ReferenceOptions;
  readonly indirections?: Element[];
  readonly ancestors?: AncestorLineage<Element>;
  readonly refractCache?: Map<string, Element>;
  readonly errorContext?: Element[];
  readonly errorPropagationCache?: Map<Element, unknown[]>;
  readonly pendingPropagations?: Array<{ referencingElement: Element; referencedElement: Element }>;
  readonly skippedReferences?: Set<Element>;
  readonly skippedReferenceIds?: Map<string, Element>;
  readonly skipsExternalLocally?: boolean;
}

/**
 * @public
 */
class OpenAPI2DereferenceVisitor {
  protected readonly indirections: Element[];

  protected readonly namespace: Namespace;

  protected readonly reference: Reference;

  protected readonly options: ReferenceOptions;

  protected readonly ancestors: AncestorLineage<Element>;

  protected readonly refractCache: Map<string, Element>;

  protected readonly errorContext: Element[];

  protected readonly errorPropagationCache: Map<Element, unknown[]> = new Map();

  protected readonly pendingPropagations: Array<{
    referencingElement: Element;
    referencedElement: Element;
  }> = [];

  /**
   * Reference, JSON Reference and Path Item elements a visitor deliberately left unresolved
   * (because of `resolve.internal` / `resolve.external`). Shared with nested visitors so a visitor
   * with a different base URI never re-resolves them, e.g. when an inlined Path Item is traversed
   * again.
   */
  protected readonly skippedReferences: Set<Element>;

  /**
   * The `skippedReferences` by their identity, which a copy of one carries in its `meta`. Shared
   * with nested visitors, so a copy made by `fragmentTransformer` stays unresolved as well.
   */
  protected readonly skippedReferenceIds: Map<string, Element>;

  /**
   * Whether external resolution is disabled only for this nested visit (`skipNestedExternal`).
   */
  protected readonly skipsExternalLocally: boolean;

  constructor({
    reference,
    namespace,
    options,
    indirections = [],
    ancestors = new AncestorLineage(),
    refractCache = new Map(),
    errorContext = [],
    errorPropagationCache = new Map(),
    pendingPropagations = [],
    skippedReferences = new Set(),
    skippedReferenceIds = new Map(),
    skipsExternalLocally = false,
  }: OpenAPI2DereferenceVisitorOptions) {
    this.indirections = indirections;
    this.namespace = namespace;
    this.reference = reference;
    this.options = options;
    this.ancestors = new AncestorLineage(...ancestors);
    this.refractCache = refractCache;
    this.errorContext = errorContext;
    this.errorPropagationCache = errorPropagationCache;
    this.pendingPropagations = pendingPropagations;
    this.skippedReferences = skippedReferences;
    this.skippedReferenceIds = skippedReferenceIds;
    this.skipsExternalLocally = skipsExternalLocally;
  }

  /**
   * Records a reference this visitor leaves unresolved, and, outside the entry document, the
   * document it is written in (`ref-origin`), which inlining would otherwise lose. An external
   * reference skipped only because of `skipNestedExternal` is not recorded: the visit of its own
   * position may resolve it.
   */
  protected markSkipped(element: Element, isExternalReference: boolean): void {
    if (isExternalReference && this.skipsExternalLocally) return;
    if (this.reference !== this.reference.refSet?.rootRef && !element.meta.hasKey('ref-origin')) {
      element.setMetaProperty('ref-origin', this.reference.uri);
    }
    this.addSkipped(element);
  }

  /**
   * Records a reference left unresolved, under an identity kept in its `meta`, so that copies of
   * it can be recognized.
   */
  protected addSkipped(element: Element): void {
    this.skippedReferences.add(element);
    if (!element.meta.hasKey('id')) {
      element.setMetaProperty('id', toValue(identityManager.identify(element)));
    }
    this.skippedReferenceIds.set(toValue(element.meta.get('id')), element);
  }

  /**
   * Marks as skipped the unchanged copies of skipped references inside a transformed fragment: a
   * copy that keeps both the identity and the `$ref` of a skipped reference. A reference the
   * transformer replaced or changed is resolved as usual.
   */
  protected markSkippedCopies(transformed: Element): void {
    if (this.skippedReferenceIds.size === 0) return;

    const visited = new Set<Element>();
    const walk = (element: unknown): void => {
      if (!isElement(element) || visited.has(element)) return;
      visited.add(element);

      if (
        isObjectElement(element) &&
        !this.skippedReferences.has(element) &&
        element.meta.hasKey('id')
      ) {
        const original = this.skippedReferenceIds.get(toValue(element.meta.get('id')));

        if (
          original !== undefined &&
          isStringElement(element.get('$ref')) &&
          toValue(element.get('$ref')) === toValue((original as ObjectElement).get('$ref'))
        ) {
          const origin = original.meta.get('ref-origin');
          if (origin !== undefined && !element.meta.hasKey('ref-origin')) {
            element.setMetaProperty('ref-origin', toValue(origin));
          }
          this.skippedReferences.add(element);
        }
      }

      const { content } = element as Element & { content: unknown };
      if (Array.isArray(content)) {
        content.forEach(walk);
      } else if (isMemberElement(element)) {
        walk(element.key);
        walk(element.value);
      } else {
        walk(content);
      }
    };

    walk(transformed);
  }

  /**
   * Whether the nested visit of a referenced fragment has external resolution disabled only
   * because of `skipNestedExternal`.
   */
  protected nestedSkipsExternalLocally(referencingElement: ObjectElement): boolean {
    return (
      this.skipsExternalLocally ||
      (this.options.resolve.external &&
        !this.getNestedVisitorOptions(referencingElement).resolve.external)
    );
  }

  /**
   * Whether a reference into the document being traversed is followed although external
   * resolution is disabled: `skipNestedExternal` only skips other documents, also when
   * `internalScope: 'entry'` classifies the reference as external.
   */
  protected followsWithinDocument(retrievalURI: string): boolean {
    return this.skipsExternalLocally && url.stripHash(this.reference.uri) === retrievalURI;
  }

  protected popErrorContext(el: Element) {
    if (this.errorContext[this.errorContext.length - 1] === el) {
      this.errorContext.pop();
    } else {
      for (let i = this.errorContext.length - 1; i >= 0; i -= 1) {
        if (this.errorContext[i] === el) {
          this.errorContext.splice(i, 1);
          break;
        }
      }
    }
  }

  protected runPropagationPass(): boolean {
    let anyPropagated = false;

    this.pendingPropagations.forEach(({ referencingElement, referencedElement }) => {
      const errorsToPropagate = this.errorPropagationCache.get(referencedElement);

      if (Array.isArray(errorsToPropagate) && errorsToPropagate.length > 0) {
        errorsToPropagate.forEach((error) => {
          const existing = this.errorPropagationCache.get(referencingElement);

          if (!existing?.includes(error)) {
            this.options.dereference.dereferenceOpts?.errors.push({
              error,
              refEl: referencingElement,
            });

            if (existing) {
              existing.push(error);
            } else {
              this.errorPropagationCache.set(referencingElement, [error]);
            }

            anyPropagated = true;
          }
        });
      }
    });

    return anyPropagated;
  }

  protected propagateErrors(): void {
    while (this.runPropagationPass()) {
      // repeat until no new errors are propagated (handles transitive chains)
    }
    this.pendingPropagations.length = 0;
  }

  protected handleDereferenceError(
    error: unknown,
    refEl: Element,
    opts?: { directAncestors?: Set<Element>; isExternalReference?: boolean },
  ) {
    if (this.options.dereference.dereferenceOpts?.continueOnError) {
      const { directAncestors, isExternalReference = false } = opts ?? {};
      const skipNestedExternal =
        this.options.dereference.dereferenceOpts?.skipNestedExternal ?? false;
      const skipPropagation = isExternalReference && skipNestedExternal;

      if (directAncestors && !skipPropagation) {
        for (const ancestor of directAncestors) {
          const existing = this.errorPropagationCache.get(ancestor);
          if (existing) {
            existing.push(error);
          } else {
            this.errorPropagationCache.set(ancestor, [error]);
          }
        }
      }

      this.options.dereference.dereferenceOpts?.errors.push({ error, refEl });

      if (!skipPropagation) {
        const affected = new Set<Element>(this.errorContext);
        affected.delete(refEl);

        this.popErrorContext(refEl);

        for (const el of affected) {
          this.options.dereference.dereferenceOpts?.errors.push({ error, refEl: el });
        }
      }

      return undefined;
    }
    throw error;
  }

  protected getNestedVisitorOptions(referencingElement: ObjectElement): ReferenceOptions {
    return {
      ...this.options,
      resolve: {
        ...this.options.resolve,
        external:
          this.options.dereference?.dereferenceOpts?.skipNestedExternal &&
          toValue(referencingElement.get('$ref')).startsWith('#')
            ? false
            : this.options.resolve.external,
      },
      dereference: {
        ...this.options.dereference,
        dereferenceOpts: {
          ...this.options.dereference?.dereferenceOpts,
          continueOnError: false,
        },
      },
    };
  }

  /**
   * Whether a reference is left unresolved because of `resolve.internal: false`: only when both
   * the document containing it and its target are the entry document. Such a reference is marked,
   * so that it stays unresolved wherever its copies end up.
   * With `internalScope: 'entry'`, `isInternalReference` already refers to the entry document.
   */
  protected keepReference(element: Element, isInternalReference: boolean): boolean {
    if (this.options.resolve.internal || !isInternalReference) return false;
    if (this.options.dereference.strategyOpts['openapi-2']?.internalScope === 'entry') return true;
    if (!isEntryDocument(this.reference)) return false;

    markFinalReference(element, 'kept');
    return true;
  }

  protected toBaseURI(uri: string): string {
    return url.resolve(this.reference.uri, url.sanitize(url.stripHash(uri)));
  }

  /**
   * The resolved URI of a `$ref`: its retrieval URI followed by the `$ref`'s fragment, if any.
   */
  protected toReferenceURI(retrievalURI: string, $ref: string): string {
    const hashIndex = $ref.indexOf('#');
    return hashIndex === -1 ? retrievalURI : `${retrievalURI}${$ref.slice(hashIndex)}`;
  }

  /**
   * Determines whether a retrieval URI is internal for the purpose of the
   * `resolve.internal` and `resolve.external` options.
   *
   * By default (`internalScope: 'document'`) a reference is internal when it points into
   * the document currently being traversed. With `internalScope: 'entry'` only references
   * pointing into the entry document are internal, so references internal to external
   * documents are treated as external.
   */
  protected isInternalRetrievalURI(retrievalURI: string): boolean {
    const internalScope = this.options.dereference.strategyOpts['openapi-2']?.internalScope;
    const entryURI = this.reference.refSet?.rootRef?.uri;

    if (internalScope === 'entry' && typeof entryURI === 'string') {
      return url.stripHash(entryURI) === retrievalURI;
    }

    return url.stripHash(this.reference.uri) === retrievalURI;
  }

  /**
   * Carries the skip state of a transformed fragment through its refraction, which creates new
   * elements: the refracted root takes the state of the fragment, and its unchanged copies of
   * skipped references, which keep their identity in `meta`, are marked as well.
   */
  protected markRefractedSkipped(fragment: Element, refracted: Element): void {
    if (refracted === fragment) return;
    if (this.skippedReferences.has(fragment) && !this.skippedReferences.has(refracted)) {
      const origin = fragment.meta.get('ref-origin');
      if (origin !== undefined && !refracted.meta.hasKey('ref-origin')) {
        refracted.setMetaProperty('ref-origin', toValue(origin));
      }
      this.skippedReferences.add(refracted);
    }
    this.markSkippedCopies(refracted);
  }

  /**
   * Applies the optional `strategyOpts['openapi-2'].fragmentTransformer` to a referenced fragment.
   * The result is cached per referenced URI and element type, so every fragment is transformed
   * once, and repeated (including circular) references resolve to the same transformed element.
   */
  protected async transformFragment(
    fragment: Element,
    reference: Reference,
    uri: string,
    referencedElementType: string,
  ): Promise<Element> {
    const fragmentTransformer: FragmentTransformer | undefined =
      this.options.dereference.strategyOpts['openapi-2']?.fragmentTransformer;

    if (typeof fragmentTransformer !== 'function') {
      return fragment;
    }

    // keyed by URI: the element at a URI is replaced once the references inside it are resolved
    const cacheKey = `fragment-transformer-${referencedElementType}-${uri}`;

    if (this.refractCache.has(cacheKey)) {
      return this.refractCache.get(cacheKey)!;
    }

    const transformed = await fragmentTransformer({
      fragment,
      document: reference.value.result as Element,
      uri,
      referencedElementType,
    });
    // copies of skipped references are recognized by identity: mark them before it is replaced
    if (transformed !== fragment) {
      this.markSkippedCopies(transformed);
    }
    // a copy of the fragment carries its identity, which the caches keyed by identity would mix up
    if (
      transformed !== fragment &&
      transformed.meta.hasKey('id') &&
      toValue(transformed.id) === toValue(fragment.id)
    ) {
      transformed.setMetaProperty('id', identityManager.generateId());
    }
    transformed.id = identityManager.identify(transformed);
    this.refractCache.set(cacheKey, transformed);

    return transformed;
  }

  protected async toReference(uri: string): Promise<Reference> {
    // detect maximum depth of resolution
    if (this.reference.depth >= this.options.resolve.maxDepth) {
      throw new MaximumResolveDepthError(
        `Maximum resolution depth of ${this.options.resolve.maxDepth} has been exceeded by file "${this.reference.uri}"`,
      );
    }

    const baseURI = this.toBaseURI(uri);
    const { refSet } = this.reference as { refSet: ReferenceSet };

    // we've already processed this Reference in past
    if (refSet.has(baseURI)) {
      return refSet.find(propEq(baseURI, 'uri'))!;
    }

    const parseResult = await parse(url.unsanitize(baseURI), {
      ...this.options,
      parse: { ...this.options.parse, mediaType: 'text/plain' },
    });

    // register new mutable reference with a refSet
    const mutableReference = new Reference({
      uri: baseURI,
      value: cloneDeep(parseResult),
      depth: this.reference.depth + 1,
    });
    refSet.add(mutableReference);

    if (this.options.dereference.immutable) {
      // register new immutable reference with a refSet
      const immutableReference = new Reference({
        uri: `immutable://${baseURI}`,
        value: parseResult,
        depth: this.reference.depth + 1,
      });
      refSet.add(immutableReference);
    }

    return mutableReference;
  }

  protected toAncestorLineage(
    ancestors: (Element | Element[] | undefined)[],
  ): [AncestorLineage<Element>, Set<Element>] {
    /**
     * Compute full ancestors lineage.
     * Ancestors are flatten to unwrap all Element instances.
     */
    const directAncestors = new Set<Element>(ancestors.filter(isElement));
    const ancestorsLineage = new AncestorLineage(...this.ancestors, directAncestors);

    return [ancestorsLineage, directAncestors];
  }

  public readonly SwaggerElement = {
    leave: (swaggerElement: SwaggerElement, key: string | number, parent: Element | undefined) => {
      if (!this.options.dereference.dereferenceOpts?.continueOnError) {
        return undefined;
      }

      this.propagateErrors();

      return !parent ? swaggerElement : undefined;
    },
  };

  public async ReferenceElement(
    referencingElement: ReferenceElement,
    key: string | number,
    parent: Element | undefined,
    path: (string | number)[],
    ancestors: [Element | Element[]],
    link: { replaceWith: (element: Element, replacer: typeof mutationReplacer) => void },
  ) {
    // skip current referencing element as it's already been access
    if (this.indirections.includes(referencingElement)) {
      return false;
    }

    // a reference left by `resolve.internal: false` stays as it is
    if (isFinalReference(referencingElement, this.options)) {
      return false;
    }

    // skip referencing element another visitor deliberately left unresolved
    if (this.skippedReferences.has(referencingElement)) {
      return false;
    }

    const [ancestorsLineage, directAncestors] = this.toAncestorLineage([...ancestors, parent]);

    const retrievalURI = this.toBaseURI(toValue(referencingElement.$ref));
    const isInternalReference = this.isInternalRetrievalURI(retrievalURI);
    const isExternalReference = !isInternalReference;

    // ignore resolving internal Reference Objects
    if (this.keepReference(referencingElement, isInternalReference)) {
      this.markSkipped(referencingElement, false);
      // skip traversing this reference element and all it's child elements
      return false;
    }
    // ignore resolving external Reference Objects
    if (
      !this.options.resolve.external &&
      isExternalReference &&
      !this.followsWithinDocument(retrievalURI)
    ) {
      this.markSkipped(referencingElement, true);
      // skip traversing this reference element and all it's child elements
      return false;
    }

    let reference: Reference;

    try {
      reference = await this.toReference(toValue(referencingElement.$ref));
    } catch (error) {
      return this.handleDereferenceError(error, referencingElement, {
        directAncestors,
        isExternalReference,
      });
    }

    const $refBaseURI = url.resolve(retrievalURI, toValue(referencingElement.$ref));

    this.indirections.push(referencingElement);

    const jsonPointer = URIFragmentIdentifier.fromURIReference($refBaseURI);

    let referencedElement: Element;

    try {
      // possibly non-semantic fragment
      referencedElement = evaluate<Element>(reference.value.result, jsonPointer);
    } catch (error) {
      this.indirections.pop();
      return this.handleDereferenceError(error, referencingElement, {
        directAncestors,
        isExternalReference,
      });
    }

    referencedElement.id = identityManager.identify(referencedElement);
    const fragment = referencedElement;

    try {
      referencedElement = await this.transformFragment(
        referencedElement,
        reference,
        this.toReferenceURI(retrievalURI, toValue(referencingElement.$ref)),
        toValue(referencingElement.meta.get('referenced-element')),
      );
    } catch (error) {
      this.indirections.pop();
      return this.handleDereferenceError(error, referencingElement, {
        directAncestors,
        isExternalReference,
      });
    }

    // a transformed fragment is a new element, which the traversal of its document never reaches
    const isTransformed = referencedElement !== fragment;

    const unrefracted = referencedElement;
    /**
     * Applying semantics to a referenced element if semantics are missing.
     */
    if (isPrimitiveElement(referencedElement)) {
      const referencedElementType = toValue(referencingElement.meta.get('referenced-element'));
      const cacheKey = `${referencedElementType}-${toValue(identityManager.identify(referencedElement))}`;

      if (this.refractCache.has(cacheKey)) {
        referencedElement = this.refractCache.get(cacheKey)!;
      } else if (isReferenceLikeElement(referencedElement)) {
        // handling indirect references
        referencedElement = ReferenceElement.refract(referencedElement);
        referencedElement.setMetaProperty('referenced-element', referencedElementType);
        this.refractCache.set(cacheKey, referencedElement);
      } else {
        // handling direct references
        const ElementClass = this.namespace.getElementClass(referencedElementType);
        referencedElement = ElementClass.refract(referencedElement);
        this.refractCache.set(cacheKey, referencedElement);
      }
    }
    if (isTransformed) {
      this.markRefractedSkipped(unrefracted, referencedElement);
    }

    // detect direct or circular reference
    if (referencingElement === referencedElement) {
      const error = new ApiDOMError('Recursive Reference Object detected');
      this.indirections.pop();
      return this.handleDereferenceError(error, referencingElement, {
        directAncestors,
        isExternalReference,
      });
    }

    // detect maximum depth of dereferencing
    if (this.indirections.length > this.options.dereference.maxDepth) {
      const error = new MaximumDereferenceDepthError(
        `Maximum dereference depth of "${this.options.dereference.maxDepth}" has been exceeded in file "${this.reference.uri}"`,
      );
      this.indirections.pop();
      return this.handleDereferenceError(error, referencingElement, {
        directAncestors,
        isExternalReference,
      });
    }

    // detect second deep dive into the same fragment and avoid it
    if (ancestorsLineage.includes(referencedElement)) {
      reference.refSet!.circular = true;

      if (this.options.dereference.circular === 'error') {
        const error = new ApiDOMError('Circular reference detected');
        this.indirections.pop();
        return this.handleDereferenceError(error, referencingElement, {
          directAncestors,
          isExternalReference,
        });
      }

      const circularURI =
        this.options.resolve.internal ||
        this.options.dereference.strategyOpts['openapi-2']?.internalScope === 'entry'
          ? undefined
          : toCircularReferenceURI(
              this.reference,
              reference,
              url.resolve(this.reference.uri, toValue(referencingElement.$ref)),
            );

      if (this.options.dereference.circular === 'replace') {
        const refElement = new RefElement(referencedElement.id, {
          type: 'reference',
          uri: reference.uri,
          $ref: circularURI ?? toValue(referencingElement.$ref),
        });
        const replacer =
          this.options.dereference.strategyOpts['openapi-2']?.circularReplacer ??
          this.options.dereference.circularReplacer;
        const replacement = markCircularReplacement(replacer(refElement), circularURI);

        link.replaceWith(replacement, mutationReplacer);

        return !parent ? replacement : false;
      }

      // leave the circular reference in place, pointing where it can still be resolved
      if (circularURI !== undefined) {
        referencingElement.set('$ref', circularURI);
        markFinalReference(referencingElement, 'circular');
        this.indirections.pop();
        return false;
      }
    }

    /**
     * Dive deep into the fragment.
     *
     * Cases to consider:
     *  1. We're crossing document boundary
     *  2. Fragment is from non-entry document
     *  3. Fragment is a Reference Object. We need to follow it to get the eventual value
     *  4. We are dereferencing the fragment lazily/eagerly depending on circular mode
     */
    const isNonEntryDocument = url.stripHash(reference.refSet!.rootRef!.uri) !== reference.uri;
    const shouldDetectCircular = ['error', 'replace'].includes(this.options.dereference.circular);
    // with internalScope 'entry', a reference back into the entry document is internal, but its
    // children must still be resolved against the entry document
    const isCrossingDocument = url.stripHash(this.reference.uri) !== retrievalURI;
    if (
      (isExternalReference ||
        isCrossingDocument ||
        isNonEntryDocument ||
        isTransformed ||
        isReferenceElement(referencedElement) ||
        shouldDetectCircular) &&
      !ancestorsLineage.includesCycle(referencedElement)
    ) {
      // append referencing reference to ancestors lineage
      directAncestors.add(referencingElement);
      this.errorContext.push(referencingElement);

      const visitor = new OpenAPI2DereferenceVisitor({
        reference,
        namespace: this.namespace,
        indirections: [...this.indirections],
        options: this.getNestedVisitorOptions(referencingElement),
        refractCache: this.refractCache,
        ancestors: ancestorsLineage,
        errorContext: this.errorContext,
        errorPropagationCache: this.errorPropagationCache,
        pendingPropagations: this.pendingPropagations,
        skippedReferences: this.skippedReferences,
        skippedReferenceIds: this.skippedReferenceIds,
        skipsExternalLocally: this.nestedSkipsExternalLocally(referencingElement),
      });
      try {
        referencedElement = await visitAsync(referencedElement, visitor, {
          keyMap,
          nodeTypeGetter: getNodeType,
        });
      } catch (error) {
        this.indirections.pop();
        return this.handleDereferenceError(error, referencingElement, {
          directAncestors,
          isExternalReference,
        });
      }

      // remove referencing reference from ancestors lineage
      directAncestors.delete(referencingElement);
      this.popErrorContext(referencingElement);
    } else if (this.options.dereference.dereferenceOpts?.continueOnError) {
      this.pendingPropagations.push({ referencingElement, referencedElement });
    }

    this.indirections.pop();

    /**
     * Creating a new version of referenced element to avoid modifying the original one.
     */
    const mergedElement = cloneShallow(referencedElement);
    // assign unique id to merged element
    mergedElement.setMetaProperty('id', identityManager.generateId());
    // annotate referenced element with info about original referencing element
    mergedElement.setMetaProperty('ref-fields', {
      // @ts-ignore
      $ref: toValue(referencingElement.$ref),
    });
    // annotate fragment with info about origin
    mergedElement.setMetaProperty('ref-origin', reference.uri);
    // annotate fragment with info about referencing element
    mergedElement.setMetaProperty(
      'ref-referencing-element-id',
      cloneDeep(identityManager.identify(referencingElement)),
    );

    // the copy of a reference left unresolved stays unresolved, and keeps the document it is written in
    if (this.skippedReferences.has(referencedElement)) {
      const origin = referencedElement.meta.get('ref-origin');
      if (origin !== undefined) mergedElement.setMetaProperty('ref-origin', toValue(origin));
      this.addSkipped(mergedElement);
    }

    /**
     * Transclude referencing element with merged referenced element.
     */
    link.replaceWith(mergedElement, mutationReplacer);

    /**
     * We're at the root of the tree, so we're just replacing the entire tree.
     */
    return !parent ? mergedElement : false;
  }

  public async PathItemElement(
    referencingElement: PathItemElement,
    key: string | number,
    parent: Element | undefined,
    path: (string | number)[],
    ancestors: [Element | Element[]],
    link: { replaceWith: (element: Element, replacer: typeof mutationReplacer) => void },
  ) {
    // ignore PathItemElement without $ref field
    if (!isStringElement(referencingElement.$ref)) {
      return undefined;
    }

    // skip current referencing element as it's already been access
    if (this.indirections.includes(referencingElement)) {
      return false;
    }

    // a reference left by `resolve.internal: false` stays as it is
    if (isFinalReference(referencingElement, this.options)) {
      return undefined;
    }

    // skip referencing element another visitor deliberately left unresolved
    if (this.skippedReferences.has(referencingElement)) {
      return undefined;
    }

    const [ancestorsLineage, directAncestors] = this.toAncestorLineage([...ancestors, parent]);

    const retrievalURI = this.toBaseURI(toValue(referencingElement.$ref));
    const isInternalReference = this.isInternalRetrievalURI(retrievalURI);
    const isExternalReference = !isInternalReference;

    // ignore resolving internal Path Item Objects
    if (this.keepReference(referencingElement, isInternalReference)) {
      this.markSkipped(referencingElement, false);
      // skip traversing this Path Item element but traverse all it's child elements
      return undefined;
    }
    // ignore resolving external Path Item Objects
    if (
      !this.options.resolve.external &&
      isExternalReference &&
      !this.followsWithinDocument(retrievalURI)
    ) {
      this.markSkipped(referencingElement, true);
      // skip traversing this Path Item element but traverse all it's child elements
      return undefined;
    }

    let reference: Reference;

    try {
      reference = await this.toReference(toValue(referencingElement.$ref));
    } catch (error) {
      return this.handleDereferenceError(error, referencingElement, {
        directAncestors,
        isExternalReference,
      });
    }

    const $refBaseURI = url.resolve(retrievalURI, toValue(referencingElement.$ref));

    this.indirections.push(referencingElement);

    const jsonPointer = URIFragmentIdentifier.fromURIReference($refBaseURI);

    let referencedElement: Element;

    try {
      // possibly non-semantic referenced element
      referencedElement = evaluate<Element>(reference.value.result, jsonPointer);
    } catch (error) {
      this.indirections.pop();
      return this.handleDereferenceError(error, referencingElement, {
        directAncestors,
        isExternalReference,
      });
    }
    referencedElement.id = identityManager.identify(referencedElement);
    const fragment = referencedElement;

    try {
      referencedElement = await this.transformFragment(
        referencedElement,
        reference,
        this.toReferenceURI(retrievalURI, toValue(referencingElement.$ref)),
        'pathItem',
      );
    } catch (error) {
      this.indirections.pop();
      return this.handleDereferenceError(error, referencingElement, {
        directAncestors,
        isExternalReference,
      });
    }

    // a transformed fragment is a new element, which the traversal of its document never reaches
    const isTransformed = referencedElement !== fragment;

    const unrefracted = referencedElement;
    /**
     * Applying semantics to a referenced element if semantics are missing.
     */
    if (isPrimitiveElement(referencedElement)) {
      const cacheKey = `pathItem-${toValue(identityManager.identify(referencedElement))}`;

      if (this.refractCache.has(cacheKey)) {
        referencedElement = this.refractCache.get(cacheKey)!;
      } else {
        referencedElement = PathItemElement.refract(referencedElement);
        this.refractCache.set(cacheKey, referencedElement);
      }
    }
    if (isTransformed) {
      this.markRefractedSkipped(unrefracted, referencedElement);
    }

    // detect direct or indirect reference
    if (referencingElement === referencedElement) {
      const error = new ApiDOMError('Recursive Path Item Object reference detected');
      this.indirections.pop();
      return this.handleDereferenceError(error, referencingElement, {
        directAncestors,
        isExternalReference,
      });
    }

    // detect maximum depth of dereferencing
    if (this.indirections.length > this.options.dereference.maxDepth) {
      const error = new MaximumDereferenceDepthError(
        `Maximum dereference depth of "${this.options.dereference.maxDepth}" has been exceeded in file "${this.reference.uri}"`,
      );
      this.indirections.pop();
      return this.handleDereferenceError(error, referencingElement, {
        directAncestors,
        isExternalReference,
      });
    }

    // detect second deep dive into the same fragment and avoid it
    if (ancestorsLineage.includes(referencedElement)) {
      reference.refSet!.circular = true;

      if (this.options.dereference.circular === 'error') {
        const error = new ApiDOMError('Circular reference detected');
        this.indirections.pop();
        return this.handleDereferenceError(error, referencingElement, {
          directAncestors,
          isExternalReference,
        });
      }

      const circularURI =
        this.options.resolve.internal ||
        this.options.dereference.strategyOpts['openapi-2']?.internalScope === 'entry'
          ? undefined
          : toCircularReferenceURI(
              this.reference,
              reference,
              url.resolve(this.reference.uri, toValue(referencingElement.$ref)),
            );

      if (this.options.dereference.circular === 'replace') {
        const refElement = new RefElement(referencedElement.id, {
          type: 'path-item',
          uri: reference.uri,
          $ref: circularURI ?? toValue(referencingElement.$ref),
        });
        const replacer =
          this.options.dereference.strategyOpts['openapi-2']?.circularReplacer ??
          this.options.dereference.circularReplacer;
        const replacement = markCircularReplacement(replacer(refElement), circularURI);

        link.replaceWith(replacement, mutationReplacer);

        return !parent ? replacement : false;
      }

      // leave the circular reference in place, pointing where it can still be resolved
      if (circularURI !== undefined) {
        referencingElement.set('$ref', circularURI);
        markFinalReference(referencingElement, 'circular');
        this.indirections.pop();
        return undefined;
      }
    }

    /**
     * Dive deep into the fragment.
     *
     * Cases to consider:
     *  1. We're crossing document boundary
     *  2. Fragment is from non-entry document
     *  3. Fragment is a Path Item Object with $ref field. We need to follow it to get the eventual value
     *  4. We are dereferencing the fragment lazily/eagerly depending on circular mode
     */
    const isNonEntryDocument = url.stripHash(reference.refSet!.rootRef!.uri) !== reference.uri;
    const shouldDetectCircular = ['error', 'replace'].includes(this.options.dereference.circular);
    // with internalScope 'entry', a reference back into the entry document is internal, but its
    // children must still be resolved against the entry document
    const isCrossingDocument = url.stripHash(this.reference.uri) !== retrievalURI;
    if (
      (isExternalReference ||
        isCrossingDocument ||
        isNonEntryDocument ||
        isTransformed ||
        (isPathItemElement(referencedElement) && isStringElement(referencedElement.$ref)) ||
        shouldDetectCircular) &&
      !ancestorsLineage.includesCycle(referencedElement)
    ) {
      // append referencing reference to ancestors lineage
      directAncestors.add(referencingElement);
      this.errorContext.push(referencingElement);

      const visitor = new OpenAPI2DereferenceVisitor({
        reference,
        namespace: this.namespace,
        indirections: [...this.indirections],
        options: this.getNestedVisitorOptions(referencingElement),
        refractCache: this.refractCache,
        ancestors: ancestorsLineage,
        errorContext: this.errorContext,
        errorPropagationCache: this.errorPropagationCache,
        pendingPropagations: this.pendingPropagations,
        skippedReferences: this.skippedReferences,
        skippedReferenceIds: this.skippedReferenceIds,
        skipsExternalLocally: this.nestedSkipsExternalLocally(referencingElement),
      });
      try {
        referencedElement = await visitAsync(referencedElement, visitor, {
          keyMap,
          nodeTypeGetter: getNodeType,
        });
      } catch (error) {
        this.indirections.pop();
        return this.handleDereferenceError(error, referencingElement, {
          directAncestors,
          isExternalReference,
        });
      }

      // remove referencing reference from ancestors lineage
      directAncestors.delete(referencingElement);
      this.popErrorContext(referencingElement);
    } else if (this.options.dereference.dereferenceOpts?.continueOnError) {
      this.pendingPropagations.push({ referencingElement, referencedElement });
    }

    this.indirections.pop();

    // with internalScope 'entry', a referenced Path Item left unresolved keeps its own `$ref`, and
    // the document it is written in
    const skippedTarget =
      this.options.dereference.strategyOpts['openapi-2']?.internalScope === 'entry' &&
      isPathItemElement(referencedElement) &&
      this.skippedReferences.has(referencedElement)
        ? referencedElement
        : undefined;

    // merge fields from referenced Path Item with referencing one
    if (isPathItemElement(referencedElement)) {
      const mergedElement = new PathItemElement(
        [...referencedElement.content] as any,
        cloneDeep(referencedElement.meta),
        cloneDeep(referencedElement.attributes),
      );
      // assign unique id to merged element
      mergedElement.setMetaProperty('id', identityManager.generateId());
      // existing keywords from referencing PathItemElement overrides ones from referenced element
      referencingElement.forEach((value: Element, keyElement: Element, item: Element) => {
        mergedElement.remove(toValue(keyElement));
        mergedElement.content.push(item);
      });
      mergedElement.remove('$ref');
      if (isFinalReference(referencedElement, this.options)) {
        mergedElement.set('$ref', toValue(referencedElement.get('$ref')));
      }

      // annotate referenced element with info about original referencing element
      mergedElement.setMetaProperty('ref-fields', {
        $ref: toValue(referencingElement.$ref),
      });
      // annotate referenced element with info about origin
      mergedElement.setMetaProperty('ref-origin', reference.uri);
      // annotate fragment with info about referencing element
      mergedElement.setMetaProperty(
        'ref-referencing-element-id',
        cloneDeep(identityManager.identify(referencingElement)),
      );

      referencedElement = mergedElement;
    }

    if (skippedTarget !== undefined && isPathItemElement(referencedElement)) {
      referencedElement.set('$ref', skippedTarget.get('$ref'));
      const origin = skippedTarget.meta.get('ref-origin');
      if (origin !== undefined) referencedElement.setMetaProperty('ref-origin', toValue(origin));
      this.addSkipped(referencedElement);
    }

    /**
     * Transclude referencing element with merged referenced element.
     */
    link.replaceWith(referencedElement, mutationReplacer);

    /**
     * We're at the root of the tree, so we're just replacing the entire tree.
     */
    return !parent ? referencedElement : undefined;
  }

  public async JSONReferenceElement(
    referencingElement: JSONReferenceElement,
    key: string | number,
    parent: Element | undefined,
    path: (string | number)[],
    ancestors: [Element | Element[]],
    link: { replaceWith: (element: Element, replacer: typeof mutationReplacer) => void },
  ) {
    // skip current referencing element as it's already been access
    if (this.indirections.includes(referencingElement)) {
      return false;
    }

    // a reference left by `resolve.internal: false` stays as it is
    if (isFinalReference(referencingElement, this.options)) {
      return false;
    }

    // skip referencing element another visitor deliberately left unresolved
    if (this.skippedReferences.has(referencingElement)) {
      return false;
    }

    const [ancestorsLineage, directAncestors] = this.toAncestorLineage([...ancestors, parent]);

    const retrievalURI = this.toBaseURI(toValue(referencingElement.$ref));
    const isInternalReference = this.isInternalRetrievalURI(retrievalURI);
    const isExternalReference = !isInternalReference;

    // ignore resolving internal JSONReference Objects
    if (this.keepReference(referencingElement, isInternalReference)) {
      this.markSkipped(referencingElement, false);
      // skip traversing this JSONReference element and all it's child elements
      return false;
    }
    // ignore resolving external JSONReference Objects
    if (
      !this.options.resolve.external &&
      isExternalReference &&
      !this.followsWithinDocument(retrievalURI)
    ) {
      this.markSkipped(referencingElement, true);
      // skip traversing this JSONReference element and all it's child elements
      return false;
    }

    let reference: Reference;

    try {
      reference = await this.toReference(toValue(referencingElement.$ref));
    } catch (error) {
      return this.handleDereferenceError(error, referencingElement, {
        directAncestors,
        isExternalReference,
      });
    }

    const $refBaseURI = url.resolve(retrievalURI, toValue(referencingElement.$ref));

    this.indirections.push(referencingElement);

    const jsonPointer = URIFragmentIdentifier.fromURIReference($refBaseURI);
    let referencedElement: Element;

    try {
      // possibly non-semantic fragment
      referencedElement = evaluate<Element>(reference.value.result, jsonPointer);
    } catch (error) {
      this.indirections.pop();
      return this.handleDereferenceError(error, referencingElement, {
        directAncestors,
        isExternalReference,
      });
    }
    referencedElement.id = identityManager.identify(referencedElement);
    const fragment = referencedElement;

    try {
      referencedElement = await this.transformFragment(
        referencedElement,
        reference,
        this.toReferenceURI(retrievalURI, toValue(referencingElement.$ref)),
        toValue(referencingElement.meta.get('referenced-element')),
      );
    } catch (error) {
      this.indirections.pop();
      return this.handleDereferenceError(error, referencingElement, {
        directAncestors,
        isExternalReference,
      });
    }

    // a transformed fragment is a new element, which the traversal of its document never reaches
    const isTransformed = referencedElement !== fragment;

    const unrefracted = referencedElement;
    /**
     * Applying semantics to a referenced element if semantics are missing.
     */
    if (isPrimitiveElement(referencedElement)) {
      const referencedElementType = toValue(referencingElement.meta.get('referenced-element'));
      const cacheKey = `${referencedElementType}-${toValue(identityManager.identify(referencedElement))}`;

      if (this.refractCache.has(cacheKey)) {
        referencedElement = this.refractCache.get(cacheKey)!;
      } else if (isJSONReferenceLikeElement(referencedElement)) {
        // handling indirect references
        referencedElement = ReferenceElement.refract(referencedElement);
        referencedElement.setMetaProperty('referenced-element', referencedElementType);
        this.refractCache.set(cacheKey, referencedElement);
      } else {
        // handling direct references
        const ElementClass = this.namespace.getElementClass(referencedElementType);
        referencedElement = ElementClass.refract(referencedElement);
        this.refractCache.set(cacheKey, referencedElement);
      }
    }
    if (isTransformed) {
      this.markRefractedSkipped(unrefracted, referencedElement);
    }

    // detect direct or circular reference
    if (referencingElement === referencedElement) {
      const error = new ApiDOMError('Recursive Reference Object detected');
      this.indirections.pop();
      return this.handleDereferenceError(error, referencingElement, {
        directAncestors,
        isExternalReference,
      });
    }

    // detect maximum depth of dereferencing
    if (this.indirections.length > this.options.dereference.maxDepth) {
      const error = new MaximumDereferenceDepthError(
        `Maximum dereference depth of "${this.options.dereference.maxDepth}" has been exceeded in file "${this.reference.uri}"`,
      );
      this.indirections.pop();
      return this.handleDereferenceError(error, referencingElement, {
        directAncestors,
        isExternalReference,
      });
    }

    // detect second deep dive into the same fragment and avoid it
    if (ancestorsLineage.includes(referencedElement)) {
      reference.refSet!.circular = true;

      if (this.options.dereference.circular === 'error') {
        const error = new ApiDOMError('Circular reference detected');
        this.indirections.pop();
        return this.handleDereferenceError(error, referencingElement, {
          directAncestors,
          isExternalReference,
        });
      }

      const circularURI =
        this.options.resolve.internal ||
        this.options.dereference.strategyOpts['openapi-2']?.internalScope === 'entry'
          ? undefined
          : toCircularReferenceURI(
              this.reference,
              reference,
              url.resolve(this.reference.uri, toValue(referencingElement.$ref)),
            );

      if (this.options.dereference.circular === 'replace') {
        const refElement = new RefElement(referencedElement.id, {
          type: 'json-reference',
          uri: reference.uri,
          $ref: circularURI ?? toValue(referencingElement.$ref),
        });
        const replacer =
          this.options.dereference.strategyOpts['openapi-2']?.circularReplacer ??
          this.options.dereference.circularReplacer;
        const replacement = markCircularReplacement(replacer(refElement), circularURI);

        link.replaceWith(replacement, mutationReplacer);

        return !parent ? replacement : false;
      }

      // leave the circular reference in place, pointing where it can still be resolved
      if (circularURI !== undefined) {
        referencingElement.set('$ref', circularURI);
        markFinalReference(referencingElement, 'circular');
        this.indirections.pop();
        return false;
      }
    }

    /**
     * Dive deep into the fragment.
     *
     * Cases to consider:
     *  1. We're crossing document boundary
     *  2. Fragment is from non-entry document
     *  3. Fragment is a JSON Reference Object. We need to follow it to get the eventual value
     *  4. We are dereferencing the fragment lazily/eagerly depending on circular mode
     */
    const isNonEntryDocument = url.stripHash(reference.refSet!.rootRef!.uri) !== reference.uri;
    const shouldDetectCircular = ['error', 'replace'].includes(this.options.dereference.circular);
    // with internalScope 'entry', a reference back into the entry document is internal, but its
    // children must still be resolved against the entry document
    const isCrossingDocument = url.stripHash(this.reference.uri) !== retrievalURI;
    if (
      (isExternalReference ||
        isCrossingDocument ||
        isNonEntryDocument ||
        isTransformed ||
        isJSONReferenceElement(referencedElement) ||
        shouldDetectCircular) &&
      !ancestorsLineage.includesCycle(referencedElement)
    ) {
      // append referencing reference to ancestors lineage
      directAncestors.add(referencingElement);
      this.errorContext.push(referencingElement);

      const visitor = new OpenAPI2DereferenceVisitor({
        reference,
        namespace: this.namespace,
        indirections: [...this.indirections],
        options: this.getNestedVisitorOptions(referencingElement),
        refractCache: this.refractCache,
        ancestors: ancestorsLineage,
        errorContext: this.errorContext,
        errorPropagationCache: this.errorPropagationCache,
        pendingPropagations: this.pendingPropagations,
        skippedReferences: this.skippedReferences,
        skippedReferenceIds: this.skippedReferenceIds,
        skipsExternalLocally: this.nestedSkipsExternalLocally(referencingElement),
      });
      try {
        referencedElement = await visitAsync(referencedElement, visitor, {
          keyMap,
          nodeTypeGetter: getNodeType,
        });
      } catch (error) {
        this.indirections.pop();
        return this.handleDereferenceError(error, referencingElement, {
          directAncestors,
          isExternalReference,
        });
      }

      // remove referencing reference from ancestors lineage
      directAncestors.delete(referencingElement);
      this.popErrorContext(referencingElement);
    } else if (this.options.dereference.dereferenceOpts?.continueOnError) {
      this.pendingPropagations.push({ referencingElement, referencedElement });
    }

    this.indirections.pop();

    /**
     * Creating a new version of referenced element to avoid modifying the original one.
     */
    const mergedElement = cloneShallow(referencedElement);
    // assign unique id to merged element
    mergedElement.setMetaProperty('id', identityManager.generateId());
    // annotate referenced element with info about original referencing element
    mergedElement.setMetaProperty('ref-fields', {
      // @ts-ignore
      $ref: toValue(referencingElement.$ref),
    });
    // annotate fragment with info about origin
    mergedElement.setMetaProperty('ref-origin', reference.uri);
    // annotate fragment with info about referencing element
    mergedElement.setMetaProperty(
      'ref-referencing-element-id',
      cloneDeep(identityManager.identify(referencingElement)),
    );

    // the copy of a reference left unresolved stays unresolved, and keeps the document it is written in
    if (this.skippedReferences.has(referencedElement)) {
      const origin = referencedElement.meta.get('ref-origin');
      if (origin !== undefined) mergedElement.setMetaProperty('ref-origin', toValue(origin));
      this.addSkipped(mergedElement);
    }

    /**
     * Transclude referencing element with merged referenced element.
     */
    link.replaceWith(mergedElement, mutationReplacer);

    /**
     * We're at the root of the tree, so we're just replacing the entire tree.
     */
    return !parent ? mergedElement : false;
  }
}

export default OpenAPI2DereferenceVisitor;
