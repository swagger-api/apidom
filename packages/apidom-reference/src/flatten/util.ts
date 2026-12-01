import {
  Element,
  ObjectElement,
  ParseResultElement,
  cloneDeep,
  dispatchRefractorPlugins,
  isArrayElement,
  isMemberElement,
  isObjectElement,
  isStringElement,
  toValue,
} from '@swagger-api/apidom-core';

import File from '../File.ts';
import Resolver from '../resolve/resolvers/Resolver.ts';
import { dereferenceApiDOM } from '../dereference/index.ts';
import { merge as mergeOptions } from '../options/util.ts';
import * as url from '../util/url.ts';
import type { FlattenStrategyOpts, ReferenceOptions } from '../options/index.ts';

type RefractorPlugin = ((toolbox: any) => any) & { pluginName?: string };

/**
 * What a flatten strategy supplies for its specification version.
 */
export interface FlattenToolkit {
  /** A media type the version's dereference strategy accepts. */
  readonly mediaType: string;
  /** Whether an element is a reference that dereferencing follows. */
  isReference(element: Element): boolean;
  /** The namespace's `refractorPluginFlattenSchemas`. */
  plugin(options: FlattenStrategyOpts): RefractorPlugin;
  createToolbox(): unknown;
  readonly keyMap: Record<string, string[]>;
  getNodeType(element: Element): string | undefined;
}

/**
 * Removes `refractorPluginFlattenSchemas` from the refractor plugins used for parsing: flatten
 * applies it itself, once external references are inlined, and external files must never be
 * flattened on their own.
 */
export const withoutFlattenPlugin = (options: ReferenceOptions): ReferenceOptions => {
  const plugins: RefractorPlugin[] | undefined = options.parse.parserOpts?.refractorOpts?.plugins;
  if (!Array.isArray(plugins)) return options;
  const kept = plugins.filter((plugin) => plugin.pluginName !== 'flatten-schemas');
  if (kept.length === plugins.length) return options;
  return {
    ...options,
    parse: {
      ...options.parse,
      parserOpts: {
        ...options.parse.parserOpts,
        refractorOpts: { ...options.parse.parserOpts.refractorOpts, plugins: kept },
      },
    },
  };
};

/**
 * Resolvers that read every file once per flatten run. The per-call clone `readFile` makes of a
 * resolver (carrying `resolverOpts`) inherits from these, so options still reach the resolver.
 */
const memoizeResolvers = (resolvers: Resolver[]): Resolver[] => {
  const reads = new Map<string, Promise<Buffer>>();
  return resolvers.map((resolver) => {
    const memoized: Resolver = Object.create(resolver);
    memoized.read = function read(this: Resolver, file: File) {
      const key = `${resolver.name}:${file.uri}`;
      if (!reads.has(key)) reads.set(key, resolver.read.call(this, file));
      return reads.get(key)!;
    };
    return memoized;
  });
};

interface Occurrence {
  readonly holder: Element;
  readonly key: string | number;
  readonly element: ObjectElement;
}

/**
 * Finds the references of the document that point into another document.
 */
const collectExternalReferences = (
  root: Element,
  baseURI: string,
  isReference: (element: Element) => boolean,
): Map<string, Occurrence[]> => {
  const groups = new Map<string, Occurrence[]>();
  const documentURI = url.stripHash(baseURI);

  const visit = (element: Element, holder: Element | undefined, key: string | number) => {
    if (isObjectElement(element) && isReference(element) && holder !== undefined) {
      const $ref = element.get('$ref');
      if (isStringElement($ref)) {
        const value = toValue($ref) as string;
        const retrievalURI = url.resolve(baseURI, url.sanitize(url.stripHash(value)));
        if (retrievalURI !== documentURI) {
          const hashIndex = value.indexOf('#');
          const uri = hashIndex === -1 ? retrievalURI : `${retrievalURI}${value.slice(hashIndex)}`;
          const groupKey = JSON.stringify([
            element.element,
            toValue(element.meta.get('referenced-element')),
            uri,
          ]);
          if (!groups.has(groupKey)) groups.set(groupKey, []);
          groups.get(groupKey)!.push({ holder, key, element });
          return;
        }
      }
    }

    if (isObjectElement(element)) {
      element.content.forEach((member) => {
        if (isMemberElement(member) && member.value !== undefined) {
          visit(member.value as Element, element, toValue(member.key) as string);
        }
      });
    } else if (isArrayElement(element)) {
      element.content.forEach((item, index) => visit(item as Element, element, index));
    }
  };
  visit(root, undefined, '');

  return groups;
};

const replace = ({ holder, key }: Occurrence, replacement: Element) => {
  if (isArrayElement(holder)) {
    holder.set(key as number, replacement);
  } else {
    (holder as ObjectElement).set(key as string, replacement);
  }
};

/**
 * Flattens an OpenAPI document: every external reference is dereferenced on its own (references
 * inside the external document resolve against that document) and transcluded, then the
 * namespace's flatten plugin is applied. The parse result is changed in place.
 */
export const flattenDocument = async (
  file: File,
  options: ReferenceOptions,
  toolkit: FlattenToolkit,
): Promise<ParseResultElement> => {
  const parseResult = file.parseResult!;
  const api = parseResult.api ?? parseResult.result;
  if (api === undefined) return parseResult;

  const groups = collectExternalReferences(api, file.uri, toolkit.isReference);
  const dereferenceOptions = mergeOptions(options, {
    parse: { mediaType: toolkit.mediaType },
    resolve: { baseURI: file.uri, resolvers: memoizeResolvers(options.resolve.resolvers) },
  });

  // one target at a time keeps the order of the files read deterministic
  for (const occurrences of groups.values()) {
    // eslint-disable-next-line no-await-in-loop
    const dereferenced = await dereferenceApiDOM(occurrences[0].element, dereferenceOptions);
    occurrences.forEach((occurrence, index) => {
      replace(occurrence, index === 0 ? dereferenced : cloneDeep(dereferenced));
    });
  }

  dispatchRefractorPlugins(api, [toolkit.plugin(options.flatten.strategyOpts)], {
    toolboxCreator: toolkit.createToolbox,
    visitorOptions: { keyMap: toolkit.keyMap, nodeTypeGetter: toolkit.getNodeType },
  });

  return parseResult;
};
