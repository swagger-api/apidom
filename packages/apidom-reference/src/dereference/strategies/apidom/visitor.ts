import { propEq } from 'ramda';
import { ApiDOMError } from '@swagger-api/apidom-error';
import {
  Element,
  RefElement,
  isElement,
  isMemberElement,
  isArrayElement,
  isObjectElement,
  isRefElement,
  toValue,
  refract,
  visit,
  cloneDeep,
} from '@swagger-api/apidom-core';
import { URIFragmentIdentifier } from '@swagger-api/apidom-json-pointer/modern';

import MaximumResolveDepthError from '../../../errors/MaximumResolveDepthError.ts';
import * as url from '../../../util/url.ts';
import {
  isEntryDocument,
  toCircularReferenceURI,
  markCircularReplacement,
  markFinalReference,
  isFinalReference,
} from '../../util.ts';
import parse from '../../../parse/index.ts';
import Reference from '../../../Reference.ts';
import ReferenceSet from '../../../ReferenceSet.ts';
import { evaluate } from './selectors/element-id.ts';
import type { ReferenceOptions } from '../../../options/index.ts';

// @ts-ignore
const visitAsync = visit[Symbol.for('nodejs.util.promisify.custom')];

/**
 * The following rules apply:
 *
 * 1. When referencing an element in the local document, the id of the element MAY be used
 * 2. When referencing remote elements, an absolute URL or relative URL MAY be used
 * 3. When a URL fragment exists in the URL given, it references the element with the matching id in the given document. The URL fragment MAY need to be URL decoded before making a match.
 * 4. When a URL fragment does not exist, the URL references the root element
 * 5. When path is used, it references the given property of the referenced element
 * 6. When path is used in an element that includes the data of the pointer (such as with ref), the referenced path MAY need to be converted to a refract structure in order to be valid
 *
 * WARNING: this implementation only supports referencing elements in the local document. Points 2-4 are not supported.
 * @public
 */

export interface ApiDOMDereferenceVisitorOptions {
  readonly reference: Reference;
  readonly options: ReferenceOptions;
  readonly ancestors?: Set<Element>;
}

/**
 * @public
 */
class ApiDOMDereferenceVisitor {
  protected readonly reference: Reference;

  protected readonly options: ReferenceOptions;

  /**
   * Elements being traversed by the outer visitors, used to detect circular references.
   */
  protected readonly ancestors: Set<Element>;

  constructor({ reference, options, ancestors = new Set() }: ApiDOMDereferenceVisitorOptions) {
    this.reference = reference;
    this.options = options;
    this.ancestors = ancestors;
  }

  protected handleDereferenceError(error: unknown, refEl: Element) {
    if (this.options.dereference.dereferenceOpts?.continueOnError) {
      this.options.dereference.dereferenceOpts?.errors.push({ error, refEl });
      return undefined;
    }
    throw error;
  }

  protected toBaseURI(uri: string): string {
    return url.resolve(this.reference.uri, url.sanitize(url.stripHash(uri)));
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

  public async RefElement(
    refElement: RefElement,
    key: string | number,
    parent: Element | undefined,
    path: (string | number)[],
    ancestors: [Element | Element[]],
  ) {
    // a reference left by `resolve.internal: false` stays as it is
    if (isFinalReference(refElement, this.options)) {
      return false;
    }

    const refURI = toValue(refElement);
    const refNormalizedURI = refURI.includes('#') ? refURI : `#${refURI}`;
    const retrievalURI = this.toBaseURI(refNormalizedURI);
    const isInternalReference = url.stripHash(this.reference.uri) === retrievalURI;
    const isExternalReference = !isInternalReference;

    // ignore resolving internal RefElements
    if (!this.options.resolve.internal && isInternalReference && isEntryDocument(this.reference)) {
      markFinalReference(refElement, 'kept');
      // skip traversing this ref element
      return false;
    }
    // ignore resolving external RefElements
    if (!this.options.resolve.external && isExternalReference) {
      // skip traversing this ref element
      return false;
    }

    let reference: Reference;

    try {
      reference = await this.toReference(refNormalizedURI);
    } catch (error) {
      return this.handleDereferenceError(error, refElement);
    }

    const refBaseURI = url.resolve(retrievalURI, refNormalizedURI);
    const elementID = URIFragmentIdentifier.fromURIReference(refBaseURI);
    let referencedElement: unknown | Element | undefined;

    try {
      referencedElement = evaluate(elementID, reference.value.result as Element);
    } catch (error) {
      return this.handleDereferenceError(error, refElement);
    }

    if (!isElement(referencedElement)) {
      const error = new ApiDOMError(`Referenced element with id="${elementID}" was not found`);
      return this.handleDereferenceError(error, refElement);
    }

    if (refElement === referencedElement) {
      const error = new ApiDOMError('RefElement cannot reference itself');
      return this.handleDereferenceError(error, refElement);
    }

    if (isRefElement(referencedElement)) {
      const error = new ApiDOMError('RefElement cannot reference another RefElement');
      return this.handleDereferenceError(error, refElement);
    }

    /**
     * When path is used, it references the given property of the referenced element. It is selected
     * before detecting cycles, as the reference is circular only if that property contains it.
     */
    const referencedElementPath: string = toValue(refElement.path);
    let selectedItems: Element[] = [];
    const targetElement = referencedElement;
    if (referencedElementPath !== 'element' && isElement(referencedElement)) {
      const property = (referencedElement as any)[referencedElementPath];
      // `content` may hold an array, whose items stay the same while the wrapping element doesn't
      selectedItems = Array.isArray(property) ? property : [];
      referencedElement = refract(property);
    }

    const lineage = new Set<Element>([
      ...this.ancestors,
      ...[...ancestors, parent].filter(isElement),
    ]);

    // a circular reference reaching outside the entry document is left in place, but rewritten
    if (
      !this.options.resolve.internal &&
      [referencedElement as Element, ...selectedItems].some(
        (element) => element === refElement || lineage.has(element),
      )
    ) {
      const circularURI = toCircularReferenceURI(
        this.reference,
        reference,
        url.resolve(this.reference.uri, refNormalizedURI),
      );

      if (circularURI !== undefined) {
        reference.refSet!.circular = true;

        if (this.options.dereference.circular === 'error') {
          const error = new ApiDOMError('Circular reference detected');
          return this.handleDereferenceError(error, refElement);
        }

        if (this.options.dereference.circular === 'replace') {
          const circularRefElement = new RefElement((targetElement as Element).id, {
            type: 'element',
            uri: reference.uri,
            $ref: circularURI,
          });
          circularRefElement.path = referencedElementPath;
          markFinalReference(circularRefElement, 'circular');
          const replacer =
            this.options.dereference.strategyOpts.apidom?.circularReplacer ??
            this.options.dereference.circularReplacer;
          const replacement = markCircularReplacement(replacer(circularRefElement), circularURI);

          if (isMemberElement(parent)) {
            parent.value = replacement; // eslint-disable-line no-param-reassign
          } else if (Array.isArray(parent)) {
            parent[key] = replacement; // eslint-disable-line no-param-reassign
          }

          return !parent ? replacement : false;
        }

        // rewritten in place, as the RefElement itself stays in the result
        // @ts-ignore
        refElement.content = circularURI; // eslint-disable-line no-param-reassign
        markFinalReference(refElement, 'circular');
        return false;
      }
    }

    /**
     * With `resolve.internal: false`, references internal to an imported document are resolved,
     * so the fragments of that document have to be traversed as well.
     */
    if (
      isExternalReference ||
      (!this.options.resolve.internal && !isEntryDocument(this.reference))
    ) {
      // dive deep into the fragment
      const visitor = new ApiDOMDereferenceVisitor({
        reference,
        options: this.options,
        ancestors: lineage,
      });
      if (referencedElementPath === 'content') {
        // traversed through its holder, as the kind of the holder matters for transclusion
        await visitAsync(targetElement, visitor);
        referencedElement = refract((targetElement as any).content);
      } else {
        referencedElement = await visitAsync(referencedElement, visitor);
      }
    }

    /**
     * Transclusion of a Ref Element SHALL be defined in the if/else block below.
     */
    if (
      isObjectElement(referencedElement) &&
      isObjectElement(ancestors[ancestors.length - 1]) &&
      Array.isArray(parent) &&
      typeof key === 'number'
    ) {
      /**
       * If the Ref Element is held by an Object Element and references an Object Element,
       * its content entries SHALL be inserted in place of the Ref Element.
       */
      parent.splice(key, 1, ...referencedElement.content);
    } else if (
      isArrayElement(referencedElement) &&
      Array.isArray(parent) &&
      typeof key === 'number'
    ) {
      /**
       * If the Ref Element is held by an Array Element and references an Array Element,
       * its content entries SHALL be inserted in place of the Ref Element.
       */
      parent.splice(key, 1, ...referencedElement.content);
    } else if (isMemberElement(parent)) {
      /**
       * The Ref Element is substituted by the Element it references.
       */
      parent.value = referencedElement; // eslint-disable-line no-param-reassign
    } else if (Array.isArray(parent)) {
      /**
       * The Ref Element is substituted by the Element it references.
       */
      parent[key] = referencedElement; // eslint-disable-line no-param-reassign
    }

    return !parent ? referencedElement : false;
  }
}

export default ApiDOMDereferenceVisitor;
