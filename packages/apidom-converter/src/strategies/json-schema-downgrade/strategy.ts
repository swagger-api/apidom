import {
  AnnotationElement,
  Element,
  ParseResultElement,
  cloneDeep,
  cloneShallow,
} from '@swagger-api/apidom-core';
import {
  File,
  Reference,
  ReferenceSet,
  dereferenceApiDOM,
  url,
} from '@swagger-api/apidom-reference';

import ConvertStrategy from '../ConvertStrategy.ts';
import type { ConverterOptions } from '../../options/index.ts';
import { createWarnings } from './index.ts';
import downgradeSchemasInDocument from './document.ts';
import createFragmentTransformer from './external.ts';
import postPass, { markPathItemFieldOrigins } from './post-pass.ts';
import type { TargetProfile } from './profile.ts';

/**
 * A URI in the form the dereference compares references with (`/my specs/a.json` becomes
 * `/my%20specs/a.json`).
 */
const normalizeURI = (uri: string): string => {
  try {
    return url.resolve(uri, '');
  } catch {
    return uri;
  }
};

/**
 * A copy of a caller's `dereference.refSet` whose entry is the converted document. The
 * dereference would otherwise use a cached parse result of the entry, without the conversion.
 */
const withConvertedEntry = (refSet: ReferenceSet, entryURI: string, api: Element) => {
  const entry = cloneShallow(api);
  entry.classes.push('result');
  const copy = new ReferenceSet();
  copy.add(new Reference({ uri: entryURI, value: new ParseResultElement([entry]) }));
  refSet.refs
    .filter((ref) => normalizeURI(ref.uri) !== entryURI)
    .forEach(({ uri, depth, value }) => copy.add(new Reference({ uri, depth, value })));
  return copy;
};

interface MediaTypeList {
  includes: (mediaType: string) => boolean;
  latest: () => string;
}

/**
 * Converts JSON Schema 2020-12 (and other JSON Schema dialects) used in an OpenAPI document into
 * Schema Objects of the same OpenAPI version, described by a target profile: a root pre-pass, the
 * apidom-reference dereference of the target with the converter's fragment transformer, and a
 * post-pass. External references are inlined and converted.
 */
abstract class JSONSchemaDowngradeStrategy extends ConvertStrategy {
  protected abstract readonly profile: TargetProfile;

  /** Media types of the source and target specification version. */
  protected abstract readonly mediaTypes: MediaTypeList;

  /** Name of the apidom-reference dereference strategy (`openapi-3-0`, `openapi-2`). */
  protected abstract readonly dereferenceStrategy: string;

  /** Whether an element is the root of a document of the source specification version. */
  protected abstract isSourceElement(element: unknown): boolean;

  /** Options of the dereference strategy set by the target besides the shared ones. */
  // eslint-disable-next-line class-methods-use-this
  protected dereferenceStrategyOpts(): Record<string, unknown> {
    return {};
  }

  canConvert(file: File, options: ConverterOptions): boolean {
    const hasRecognizedTargetMediaType = this.mediaTypes.includes(options.convert.targetMediaType);
    let hasRecognizedSourceMediaType = false;

    if (this.mediaTypes.includes(options.convert.sourceMediaType)) {
      hasRecognizedSourceMediaType = true;
    } else if (file.mediaType !== 'text/plain') {
      hasRecognizedSourceMediaType = this.mediaTypes.includes(file.mediaType);
    } else if (this.isSourceElement(file.parseResult?.result)) {
      hasRecognizedSourceMediaType = true;
    }

    return hasRecognizedSourceMediaType && hasRecognizedTargetMediaType;
  }

  async convert(file: File, options: ConverterOptions): Promise<ParseResultElement> {
    const { profile } = this;
    const parseResult = cloneDeep(file.parseResult!) as ParseResultElement;
    const { api } = parseResult as { api: Element };
    const entryURI = normalizeURI(file.uri);
    const warnings = createWarnings();
    const annotations: AnnotationElement[] = [];

    downgradeSchemasInDocument(api, entryURI, profile.findSchemaPositions(api), warnings, profile);
    markPathItemFieldOrigins(api, entryURI, profile);
    annotations.push(...warnings.annotations);

    const strategyOpts = options.dereference.strategyOpts[this.dereferenceStrategy] ?? {};
    const refSet = options.dereference.refSet
      ? withConvertedEntry(options.dereference.refSet, entryURI, api)
      : null;
    const dereferenced = await dereferenceApiDOM(api, {
      ...options,
      parse: {
        ...options.parse,
        mediaType: this.mediaTypes.latest(),
        parsers: options.parse.parsers.filter((parser) => parser.name !== 'binary'),
      },
      resolve: {
        ...options.resolve,
        baseURI: entryURI,
        internal: false,
        resolverOpts: {
          ...options.resolve.resolverOpts,
          urlAllowList: options.convert.httpAllowList,
        },
      },
      dereference: {
        ...options.dereference,
        refSet,
        strategyOpts: {
          ...options.dereference.strategyOpts,
          [this.dereferenceStrategy]: {
            ...strategyOpts,
            ...this.dereferenceStrategyOpts(),
            internalScope: 'entry',
            fragmentTransformer: createFragmentTransformer(annotations, profile),
          },
        },
      },
    });

    refSet?.clean();

    const postPassWarnings = createWarnings();
    postPass(
      dereferenced,
      {
        entryURI,
        targetMediaType: options.convert.targetMediaType,
        circular: options.dereference.circular,
      },
      postPassWarnings,
      profile,
    );
    annotations.push(...postPassWarnings.annotations);

    parseResult.replaceResult(dereferenced);
    annotations.forEach((annotation) => parseResult.push(annotation));

    return parseResult;
  }
}

export default JSONSchemaDowngradeStrategy;
