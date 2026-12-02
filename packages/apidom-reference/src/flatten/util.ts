import { identity } from 'ramda';
import {
  Element,
  ObjectElement,
  ParseResultElement,
  cloneDeep,
  dispatchRefractorPlugins,
  isArrayElement,
  isMemberElement,
  isObjectElement,
  isRefElement,
  isStringElement,
  toValue,
} from '@swagger-api/apidom-core';

import File from '../File.ts';
import Reference from '../Reference.ts';
import ReferenceSet from '../ReferenceSet.ts';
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
  /** The name of the version's dereference strategy, the key of its `strategyOpts`. */
  readonly name: string;
  /** A media type the version's dereference strategy accepts. */
  readonly mediaType: string;
  /** Whether an element is a reference that dereferencing follows. */
  isReference(element: Element): boolean;
  /** The namespace's `refractorPluginFlattenSchemas`. */
  plugin(options: FlattenStrategyOpts): RefractorPlugin;
  /**
   * The URI a reference points to, including its fragment, when it depends on more than the
   * document it is in, for example on the `$id` of the schemas around a Schema `$ref`. When
   * absent, or when it returns `undefined`, the `$ref` is resolved against the document.
   */
  resolveReference?(element: Element, baseURI: string): string | undefined;
  /**
   * The URI an element identifies itself with, for example the `$id` of a Schema. References to
   * the identifiers of the document stay in the document, whatever their URI.
   */
  resolveIdentifier?(element: Element, baseURI: string): string | undefined;
  createToolbox(): unknown;
  /** Whether an element is a Schema, where every reference is a reference to a schema. */
  isSchema(element: Element): boolean;
  /** A reference to a schema, in the form the version's dereference strategy follows. */
  createSchemaReference(uri: string): ObjectElement;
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
  /** The resolved URI of the reference, including its fragment. */
  readonly uri: string;
}

const resolveURI = (
  element: ObjectElement,
  baseURI: string,
  resolveReference: FlattenToolkit['resolveReference'],
): string | undefined => {
  const $ref = element.get('$ref');
  if (!isStringElement($ref)) return undefined;

  const scoped = resolveReference?.(element, baseURI);
  if (scoped !== undefined) return scoped;

  const value = toValue($ref) as string;
  const retrievalURI = url.resolve(baseURI, url.sanitize(url.stripHash(value)));
  const hashIndex = value.indexOf('#');
  return hashIndex === -1 ? retrievalURI : `${retrievalURI}${value.slice(hashIndex)}`;
};

const forEachChild = (
  element: Element,
  callback: (child: Element, key: string | number) => void,
) => {
  if (isObjectElement(element)) {
    element.content.forEach((member) => {
      if (isMemberElement(member) && member.value !== undefined) {
        callback(member.value as Element, toValue(member.key) as string);
      }
    });
  } else if (isArrayElement(element)) {
    element.content.forEach((item, index) => callback(item as Element, index));
  }
};

/**
 * The URIs the document identifies resources inside itself with (`$id` of embedded schemas).
 */
const collectEmbeddedResources = (
  root: Element,
  baseURI: string,
  resolveIdentifier: FlattenToolkit['resolveIdentifier'],
): Set<string> => {
  const identifiers = new Set<string>();
  if (resolveIdentifier === undefined) return identifiers;
  const seen = new Set<Element>();

  const visit = (element: Element) => {
    if (seen.has(element)) return;
    seen.add(element);

    const identifier = resolveIdentifier(element, baseURI);
    if (identifier !== undefined) identifiers.add(url.stripHash(identifier));
    forEachChild(element, visit);
  };
  visit(root);

  return identifiers;
};

/**
 * Whether a reference stays inside the document: it points to the document itself or to a
 * resource the document embeds.
 */
const isInternalURI = (uri: string, documentURI: string, embedded: Set<string>) => {
  const retrievalURI = url.stripHash(uri);
  return retrievalURI === documentURI || embedded.has(retrievalURI);
};

/**
 * Finds the references of the document that point into another document. References to the same
 * target are grouped only when they are equal, because what a reference carries besides `$ref`
 * (sibling keywords, `description`, `summary`) is merged into the element it is replaced with.
 */
const collectExternalReferences = (
  root: Element,
  baseURI: string,
  toolkit: Pick<FlattenToolkit, 'isReference' | 'resolveReference' | 'resolveIdentifier'>,
): Map<string, Occurrence[]> => {
  const groups = new Map<string, Occurrence[]>();
  const documentURI = url.stripHash(baseURI);
  const embedded = collectEmbeddedResources(root, baseURI, toolkit.resolveIdentifier);
  const seen = new Set<Element>();

  const visit = (element: Element, holder: Element | undefined, key: string | number) => {
    if (isObjectElement(element) && toolkit.isReference(element) && holder !== undefined) {
      const uri = resolveURI(element, baseURI, toolkit.resolveReference);
      if (uri !== undefined && !isInternalURI(uri, documentURI, embedded)) {
        const groupKey = JSON.stringify([
          element.element,
          toValue(element.meta.get('referenced-element')),
          uri,
          toValue(element),
          toValue(element.meta.get('ancestorsSchemaIdentifiers')),
        ]);
        if (!groups.has(groupKey)) groups.set(groupKey, []);
        groups.get(groupKey)!.push({ holder, key, element, uri });
        return;
      }
    }

    // already dereferenced ApiDOM can be cyclic
    if (seen.has(element)) return;
    seen.add(element);

    forEachChild(element, (child, childKey) => visit(child, element, childKey));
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

const withFragment = (uri: string, $ref: string) => {
  const hashIndex = $ref.indexOf('#');
  return `${url.stripHash(uri)}${hashIndex === -1 ? '' : $ref.slice(hashIndex)}`;
};

interface Marker extends Occurrence {
  /**
   * The URI of the resource a reference without fragment identifies. A document, or a schema
   * with an `$id`, which is not told apart by the URI of the document it is in.
   */
  readonly identity?: string;
  /** Whether the marker is inside a Schema, which makes it a reference to a schema. */
  readonly insideSchema: boolean;
}

const hasFragment = ($ref: string) => {
  const hashIndex = $ref.indexOf('#');
  return hashIndex !== -1 && $ref.slice(hashIndex) !== '#';
};

/**
 * With `dereference.circular: 'replace'`, a cycle ends in a RefElement, with meta `uri` (the
 * document of the target) and `$ref` (the reference as written).
 */
const scanMarkers = (roots: Element[], toolkit: Pick<FlattenToolkit, 'isSchema'>): Marker[] => {
  const markers: Marker[] = [];
  const seen = new Set<Element>();

  const visit = (
    element: Element,
    holder: Element | undefined,
    key: string | number,
    insideSchema: boolean,
  ) => {
    if (seen.has(element)) return;
    seen.add(element);

    if (isRefElement(element) && holder !== undefined) {
      const uri = toValue(element.meta.get('uri'));
      const $ref = toValue(element.meta.get('$ref'));
      if (typeof uri === 'string' && typeof $ref === 'string') {
        markers.push({
          holder,
          key,
          element: element as unknown as ObjectElement,
          uri: withFragment(uri, $ref),
          identity: hasFragment($ref)
            ? undefined
            : url.resolve(uri, url.sanitize(url.stripHash($ref))),
          insideSchema,
        });
      }
      return;
    }

    const inside = insideSchema || toolkit.isSchema(element);
    forEachChild(element, (child, childKey) => visit(child, element, childKey, inside));
  };
  roots.forEach((root) => visit(root, undefined, '', false));

  return markers;
};

/**
 * The schemas with an `$id` in the trees, by the URI the `$id` resolves to.
 */
const collectIdentities = (
  trees: Element[],
  resolveIdentifier: FlattenToolkit['resolveIdentifier'],
): Map<string, Element> => {
  const identities = new Map<string, Element>();
  if (resolveIdentifier === undefined) return identities;
  const seen = new Set<Element>();

  const visit = (element: Element, base: string | undefined) => {
    if (seen.has(element)) return;
    seen.add(element);

    const origin = toValue(element.meta.get('ref-origin'));
    const documentURI = typeof origin === 'string' ? origin : base;
    if (documentURI !== undefined) {
      const identifier = resolveIdentifier(element, documentURI);
      if (identifier !== undefined && !identities.has(url.stripHash(identifier))) {
        identities.set(url.stripHash(identifier), element);
      }
    }
    forEachChild(element, (child) => visit(child, documentURI));
  };
  trees.forEach((tree) => visit(tree, undefined));

  return identities;
};

interface DereferencedGroup {
  readonly tree: Element;
  /** The reference that was dereferenced. */
  readonly template: ObjectElement;
}

/**
 * Puts the element a cycle ends at back in place of its RefElement, so the plugin sees the cycle
 * as with `'ignore'` and turns it into a `$ref` to the extracted schema.
 *
 * The element is the target dereferenced on its own, found by the URI of the reference, or by
 * the `$id` of the schema for a reference without fragment. What a reference carries besides
 * `$ref` (siblings) must not end up in the cycle, so only a reference without any is used as
 * it is. Any other target, and the end of a chain of references, whose identity the dereference
 * strategies don't leave in the metadata, is dereferenced as a reference of its own: a
 * reference to a schema when the cycle is in a schema, otherwise of the kind that led to it.
 * A RefElement whose target can't be found is left as it is.
 */
const restoreCycles = async (
  api: Element,
  canonical: Map<string, Element>,
  groups: DereferencedGroup[],
  toolkit: FlattenToolkit,
  dereferenceTarget: (reference: ObjectElement) => Promise<Element>,
) => {
  const templates = new Map<string, ObjectElement>();
  const note = (tree: Element, template: ObjectElement) =>
    scanMarkers([tree], toolkit).forEach(({ uri }) => {
      if (!templates.has(uri)) templates.set(uri, template);
    });
  groups.forEach(({ tree, template }) => note(tree, template));

  const added: Element[] = [];
  const attempted = new Set<string>();

  for (;;) {
    const identities = collectIdentities([...canonical.values()], toolkit.resolveIdentifier);
    const markers = scanMarkers([api, ...added], toolkit);
    const targetOf = (marker: Marker) =>
      (marker.identity === undefined ? undefined : identities.get(marker.identity)) ??
      canonical.get(marker.uri);
    const missing = markers.find(
      (marker) =>
        targetOf(marker) === undefined &&
        !attempted.has(marker.uri) &&
        templates.has(marker.uri) &&
        (marker.identity === undefined || marker.identity === url.stripHash(marker.uri)),
    );

    if (missing === undefined) {
      markers.forEach((marker) => {
        const target = targetOf(marker);
        if (target !== undefined) replace(marker, target);
      });
      return;
    }

    attempted.add(missing.uri);
    const template = templates.get(missing.uri)!;
    let reference: ObjectElement;
    if (missing.insideSchema) {
      reference = toolkit.createSchemaReference(missing.uri);
    } else {
      reference = cloneDeep(template);
      reference.keys().forEach((key) => reference.remove(key as string));
      reference.set('$ref', missing.uri);
    }

    // eslint-disable-next-line no-await-in-loop
    const element = await dereferenceTarget(reference);
    added.push(element);
    canonical.set(missing.uri, element);
    note(element, template);
  }
};

const ROOT_NAME = '__apidom-flatten-root__';

const hasCustomCircularReplacer = (options: ReferenceOptions, strategyName: string) => {
  const replacer =
    options.dereference.strategyOpts?.[strategyName]?.circularReplacer ??
    options.dereference.circularReplacer;
  return replacer !== identity;
};

/**
 * References of the element, and of what it carries, are made absolute when they would resolve to
 * another document against the root of the ReferenceSet they are dereferenced in than against the
 * entry document: those into the entry document, and those with a query only.
 */
const absolutizeReferences = (
  element: ObjectElement,
  entryURI: string,
  rootURI: string,
  toolkit: FlattenToolkit,
  embedded: Set<string>,
) => {
  const seen = new Set<Element>();

  const visit = (child: Element) => {
    if (seen.has(child)) return;
    seen.add(child);

    if (isObjectElement(child) && toolkit.isReference(child)) {
      const uri = resolveURI(child, entryURI, toolkit.resolveReference);
      const rootRelativeURI = resolveURI(child, rootURI, toolkit.resolveReference);
      if (
        uri !== undefined &&
        rootRelativeURI !== undefined &&
        url.stripHash(uri) !== url.stripHash(rootRelativeURI) &&
        !embedded.has(url.stripHash(uri))
      ) {
        child.set('$ref', uri);
      }
    }
    forEachChild(child, visit);
  };
  visit(element);
};

/**
 * Dereferences one external reference. The reference is the root of its own ReferenceSet, which
 * lives next to the real URI of the entry document, so references back into the entry resolve
 * against the whole document. A ReferenceSet given in the options is never used: it would be
 * looked up by the entry URI instead of the reference.
 */
const dereferenceReference = async (
  element: ObjectElement,
  entry: ParseResultElement,
  entryURI: string,
  options: ReferenceOptions,
  toolkit: FlattenToolkit,
  embedded: Set<string>,
): Promise<Element> => {
  const rootURI = url.resolve(entryURI, ROOT_NAME);
  const reference = cloneDeep(element);
  absolutizeReferences(reference, entryURI, rootURI, toolkit, embedded);
  const root = new ParseResultElement([reference]);
  reference.classes.push('result');
  // the reference is replaced by what it points to, which is not marked as the result
  Object.defineProperty(root, 'result', { configurable: true, get: () => root.get(0) });

  // the entry is changed by dereferencing, so it is cloned when first needed
  let entryClone: ParseResultElement | undefined;
  const entryReference = new Reference({ uri: entryURI, value: entry });
  Object.defineProperty(entryReference, 'value', {
    configurable: true,
    enumerable: true,
    get: () => {
      entryClone ??= cloneDeep(entry);
      return entryClone;
    },
  });

  const refSet = new ReferenceSet();
  refSet.add(new Reference({ uri: rootURI, value: root }));
  refSet.add(entryReference);

  // not merged: a ReferenceSet is a class instance, which merging would turn into a plain object
  const merged = mergeOptions(options, { resolve: { baseURI: rootURI } });
  const dereferenceOptions = {
    ...merged,
    dereference: { ...merged.dereference, refSet, immutable: false },
  };

  try {
    const dereferenced = await dereferenceApiDOM(root, dereferenceOptions);
    return (dereferenced as unknown as ParseResultElement).get(0);
  } finally {
    refSet.clean();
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

  // a relative URI of the entry would make every URI resolved against it differ from it
  const entryURI = url.sanitize(url.stripHash(url.resolve(url.cwd(), file.uri)));
  const embedded = collectEmbeddedResources(api, entryURI, toolkit.resolveIdentifier);
  const groups = collectExternalReferences(api, entryURI, toolkit);
  const dereferenceOptions = mergeOptions(options, {
    parse: { mediaType: toolkit.mediaType },
    resolve: { resolvers: memoizeResolvers(options.resolve.resolvers) },
  });
  const dereferenceOne = (element: ObjectElement) =>
    dereferenceReference(element, parseResult, entryURI, dereferenceOptions, toolkit, embedded);

  const restoresCycles =
    options.dereference.circular === 'replace' && !hasCustomCircularReplacer(options, toolkit.name);
  // what the references without anything besides $ref were dereferenced to, by their URI
  const canonical = new Map<string, Element>();
  const dereferencedGroups: DereferencedGroup[] = [];

  // one target at a time keeps the order of the files read deterministic
  for (const occurrences of groups.values()) {
    const [{ element, uri }] = occurrences;
    // eslint-disable-next-line no-await-in-loop
    const dereferenced = await dereferenceOne(element);
    if (element.keys().every((key) => key === '$ref') && !canonical.has(uri)) {
      canonical.set(uri, dereferenced);
    }
    dereferencedGroups.push({ tree: dereferenced, template: element });
    occurrences.forEach((occurrence, index) => {
      replace(occurrence, index === 0 ? dereferenced : cloneDeep(dereferenced));
    });
  }

  if (restoresCycles) {
    await restoreCycles(api, canonical, dereferencedGroups, toolkit, dereferenceOne);
  }

  dispatchRefractorPlugins(api, [toolkit.plugin(options.flatten?.strategyOpts ?? {})], {
    toolboxCreator: toolkit.createToolbox,
    visitorOptions: { keyMap: toolkit.keyMap, nodeTypeGetter: toolkit.getNodeType },
  });

  return parseResult;
};
