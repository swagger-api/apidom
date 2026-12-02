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
import {
  URIFragmentIdentifier,
  evaluate as jsonPointerEvaluate,
} from '@swagger-api/apidom-json-pointer/modern';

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
  /** Whether an element is a Discriminator, whose `mapping` values are references nobody follows. */
  isDiscriminator?(element: Element): boolean;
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
const memoizeResolvers = (resolvers: Resolver[]): Resolver[] =>
  resolvers.map((resolver) => {
    // per instance: resolvers of one kind share a name, and a fallback must not get the
    // rejection of the resolver before it
    const reads = new Map<string, Promise<Buffer>>();
    const memoized: Resolver = Object.create(resolver);
    memoized.read = function read(this: Resolver, file: File) {
      if (!reads.has(file.uri)) reads.set(file.uri, resolver.read.call(this, file));
      return reads.get(file.uri)!;
    };
    return memoized;
  });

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

/**
 * `toValue`, except that a cycle (left by dereferencing circular references) is written as the
 * distance to the element it returns to, so what a reference carries can be compared when it
 * has one.
 */
const signatureOf = (element: Element, ancestors: Element[] = []): unknown => {
  const cycle = ancestors.lastIndexOf(element);
  if (cycle !== -1) return { $cycle: ancestors.length - cycle };

  if (isObjectElement(element)) {
    ancestors.push(element);
    // fromEntries defines the properties: assigning one named `__proto__` would set the prototype
    const signature = Object.fromEntries(
      element.content
        .filter(isMemberElement)
        .filter((member) => member.value !== undefined)
        .map((member) => [
          String(toValue(member.key)),
          signatureOf(member.value as Element, ancestors),
        ]),
    );
    ancestors.pop();
    return signature;
  }
  if (isArrayElement(element)) {
    ancestors.push(element);
    const signature = element.content.map((item) => signatureOf(item as Element, ancestors));
    ancestors.pop();
    return signature;
  }
  return toValue(element);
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
          signatureOf(element),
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
   * The resource the reference names: a document, or a schema with an `$id`. Without a URI of its
   * own, a reference inside a schema with an `$id` is relative to it.
   */
  readonly resourceURI: string;
  /** What follows the `#`: a JSON Pointer, or nothing. */
  readonly fragment: string;
  /** The reference has no URI of its own and is inside a schema with an `$id`. */
  readonly scoped: boolean;
  /** Whether the marker is inside a Schema, which makes it a reference to a schema. */
  readonly insideSchema: boolean;
}

/**
 * With `dereference.circular: 'replace'`, a cycle ends in a RefElement, with meta `uri` (the
 * document of the target) and `$ref` (the reference as written).
 */
const scanMarkers = (
  roots: Element[],
  toolkit: Pick<FlattenToolkit, 'isSchema' | 'resolveIdentifier'>,
): Marker[] => {
  const markers: Marker[] = [];
  const seen = new Set<Element>();

  const visit = (
    element: Element,
    holder: Element | undefined,
    key: string | number,
    insideSchema: boolean,
    origin: string | undefined,
    resource: string | undefined,
  ) => {
    if (seen.has(element)) return;
    seen.add(element);

    if (isRefElement(element) && holder !== undefined) {
      const uri = toValue(element.meta.get('uri'));
      const $ref = toValue(element.meta.get('$ref'));
      if (typeof uri === 'string' && typeof $ref === 'string') {
        const hashIndex = $ref.indexOf('#');
        const uriPart = hashIndex === -1 ? $ref : $ref.slice(0, hashIndex);
        const scoped = uriPart === '' && resource !== undefined;
        markers.push({
          holder,
          key,
          element: element as unknown as ObjectElement,
          uri: withFragment(uri, $ref),
          resourceURI: scoped
            ? resource!
            : url.resolve(resource ?? origin ?? uri, url.sanitize(uriPart)),
          fragment: hashIndex === -1 ? '' : $ref.slice(hashIndex + 1),
          scoped,
          insideSchema,
        });
      }
      return;
    }

    const ownOrigin = toValue(element.meta.get('ref-origin'));
    const here = typeof ownOrigin === 'string' ? ownOrigin : origin;
    const identifier = here === undefined ? undefined : toolkit.resolveIdentifier?.(element, here);
    const inResource = identifier === undefined ? resource : url.stripHash(identifier);
    const inside = insideSchema || toolkit.isSchema(element);
    forEachChild(element, (child, childKey) => {
      visit(child, element, childKey, inside, here, inResource);
    });
  };
  roots.forEach((root) => visit(root, undefined, '', false, undefined, undefined));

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
  /** Where it points to, with the fragment. */
  readonly uri: string;
}

/** A reference to the URI, of the kind of the template, without what the template carries. */
const bareReference = (template: ObjectElement, uri: string): ObjectElement => {
  const reference = cloneDeep(template);
  reference.keys().forEach((key) => reference.remove(key as string));
  reference.set('$ref', uri);
  return reference;
};

const evaluateFragment = (resource: Element, fragment: string): Element | undefined => {
  if (fragment === '') return resource;
  try {
    return jsonPointerEvaluate(resource, URIFragmentIdentifier.fromURIReference(`#${fragment}`));
  } catch {
    return undefined;
  }
};

/**
 * Puts the element a cycle ends at back in place of its RefElement, so the plugin sees the cycle
 * as with `'ignore'` and turns it into a `$ref` to the extracted schema.
 *
 * The element is the target dereferenced on its own, found by the URI of the reference, or, for a
 * reference to a schema with an `$id` or relative to the one around it (`#`, `#/$defs/Node`), by
 * the `$id` and the JSON Pointer in it. What a reference carries besides `$ref` (siblings) must
 * not end up in the cycle, so only a reference without any is used as it is. Any other target, and
 * the end of a chain of references, whose identity the dereference strategies don't leave in the
 * metadata, is dereferenced as a reference of its own: a reference to a schema when the cycle is
 * in a schema, otherwise of the kind that led to it. So is the resource around a reference
 * relative to it, when the reference to it had siblings. A RefElement whose target can't be found
 * is left as it is.
 */
const restoreCycles = async (
  api: Element,
  canonical: Map<string, Element>,
  groups: DereferencedGroup[],
  toolkit: FlattenToolkit,
  dereferenceTarget: (reference: ObjectElement) => Promise<Element>,
) => {
  const templates = new Map<string, DereferencedGroup>();
  const resourceGroups = new Map<string, DereferencedGroup>();
  const note = (tree: Element, group: DereferencedGroup) =>
    scanMarkers([tree], toolkit).forEach((marker) => {
      if (!templates.has(marker.uri)) templates.set(marker.uri, group);
      if (marker.scoped && !resourceGroups.has(marker.resourceURI)) {
        resourceGroups.set(marker.resourceURI, group);
      }
    });
  groups.forEach((group) => note(group.tree, group));

  const added: Element[] = [];
  const attempted = new Set<string>();

  for (;;) {
    const identities = collectIdentities([...canonical.values()], toolkit.resolveIdentifier);
    const markers = scanMarkers([api, ...added], toolkit);
    const targetOf = (marker: Marker): Element | undefined => {
      const resource = identities.get(marker.resourceURI);
      if (resource !== undefined) return evaluateFragment(resource, marker.fragment);
      return marker.scoped ? undefined : canonical.get(marker.uri);
    };

    // the resource around a reference relative to it, dereferenced without siblings
    const scopedMissing = markers.find(
      (marker) =>
        marker.scoped &&
        targetOf(marker) === undefined &&
        !attempted.has(`resource:${marker.resourceURI}`) &&
        resourceGroups.has(marker.resourceURI),
    );
    const missing = markers.find(
      (marker) =>
        !marker.scoped &&
        targetOf(marker) === undefined &&
        !attempted.has(marker.uri) &&
        templates.has(marker.uri) &&
        (marker.fragment !== '' || marker.resourceURI === url.stripHash(marker.uri)),
    );

    if (scopedMissing !== undefined) {
      attempted.add(`resource:${scopedMissing.resourceURI}`);
      const group = resourceGroups.get(scopedMissing.resourceURI)!;
      // eslint-disable-next-line no-await-in-loop
      const element = await dereferenceTarget(bareReference(group.template, group.uri));
      added.push(element);
      if (!canonical.has(group.uri)) canonical.set(group.uri, element);
      note(element, group);
    } else if (missing !== undefined) {
      attempted.add(missing.uri);
      const group = templates.get(missing.uri)!;
      const reference = missing.insideSchema
        ? toolkit.createSchemaReference(missing.uri)
        : bareReference(group.template, missing.uri);

      // eslint-disable-next-line no-await-in-loop
      const element = await dereferenceTarget(reference);
      added.push(element);
      canonical.set(missing.uri, element);
      note(element, group);
    } else {
      markers.forEach((marker) => {
        const target = targetOf(marker);
        if (target !== undefined) replace(marker, target);
      });
      return;
    }
  }
};

/**
 * The URI the reference is registered under: next to the entry document, so relative references
 * resolve alike, and with a name that no document of the run has.
 */
const syntheticRootURI = (entryURI: string, taken: Set<string>) => {
  for (;;) {
    const root = url.resolve(
      entryURI,
      `__apidom-flatten-root-${Math.random().toString(36).slice(2)}__`,
    );
    if (root !== entryURI && !taken.has(root)) return root;
  }
};

/**
 * The URI references of the entry document may use for the document itself, as a reference with
 * a fragment only: the flatten plugin follows those when a schema moves.
 */
const normalizeEntryReferences = (api: Element, entryURI: string, toolkit: FlattenToolkit) => {
  const documentURI = url.stripHash(entryURI);
  const seen = new Set<Element>();
  const fragmentOnly = (uri: string) => {
    const hashIndex = uri.indexOf('#');
    return hashIndex === -1 ? '#' : uri.slice(hashIndex);
  };
  const toDocument = (value: string): string | undefined => {
    const resolved = url.resolve(entryURI, url.sanitize(url.stripHash(value)));
    if (url.stripHash(resolved) !== documentURI) return undefined;
    const hashIndex = value.indexOf('#');
    return hashIndex === -1 ? '#' : value.slice(hashIndex);
  };

  const visit = (element: Element, insideResource: boolean) => {
    if (seen.has(element)) return;
    seen.add(element);

    // inside a schema with an $id, a reference with a fragment only is relative to it
    const inside = insideResource || toolkit.resolveIdentifier?.(element, entryURI) !== undefined;
    if (!inside && isObjectElement(element)) {
      const $ref = element.get('$ref');
      if (toolkit.isReference(element) && isStringElement($ref)) {
        const uri = resolveURI(element, entryURI, toolkit.resolveReference);
        if (!(toValue($ref) as string).startsWith('#') && uri !== undefined) {
          if (url.stripHash(uri) === documentURI) element.set('$ref', fragmentOnly(uri));
        }
      }
      const mapping = toolkit.isDiscriminator?.(element) ? element.get('mapping') : undefined;
      if (isObjectElement(mapping)) {
        mapping.content.forEach((member) => {
          if (!isMemberElement(member) || !isStringElement(member.value)) return;
          const value = toValue(member.value) as string;
          // a schema name is not a reference to a document
          if (value.startsWith('#') || !/[/.]/.test(value)) return;
          const local = toDocument(value);
          if (local !== undefined) mapping.set(toValue(member.key) as string, local);
        });
      }
    }
    forEachChild(element, (child) => visit(child, inside));
  };
  visit(api, false);
};

/**
 * The value of a discriminator mapping is a schema name or a reference. Dereferencing leaves it
 * alone, so inside what an external document brought in it would mean something else: relative
 * to the entry document. It is made a reference to the external document.
 */
const rebaseMapping = (value: string, origin: string): string => {
  if (/^[a-z][a-z\d+.-]*:/i.test(value)) return value;
  if (value.startsWith('#')) return `${url.stripHash(origin)}${value}`;
  if (/[/.]/.test(value)) return url.resolve(origin, value);
  return `${url.stripHash(origin)}#/components/schemas/${value}`;
};

/**
 * Rebases the discriminator mappings of what a reference brought in, against the document each
 * part comes from. What the reference carried itself (`siblings`) comes from the entry document.
 */
const rebaseMappings = (tree: Element, siblings: string[], toolkit: FlattenToolkit) => {
  if (toolkit.isDiscriminator === undefined) return;
  const seen = new Set<Element>();

  const visit = (element: Element, origin: string | undefined) => {
    if (seen.has(element)) return;
    seen.add(element);

    const ownOrigin = toValue(element.meta.get('ref-origin'));
    const here = typeof ownOrigin === 'string' ? ownOrigin : origin;
    if (here !== undefined && isObjectElement(element) && toolkit.isDiscriminator!(element)) {
      const mapping = element.get('mapping');
      if (isObjectElement(mapping)) {
        mapping.content.forEach((member) => {
          if (!isMemberElement(member) || !isStringElement(member.value)) return;
          const key = toValue(member.key) as string;
          mapping.set(key, rebaseMapping(toValue(member.value) as string, here));
        });
      }
    }
    forEachChild(element, (child, key) => {
      visit(child, element === tree && siblings.includes(String(key)) ? undefined : here);
    });
  };
  visit(tree, undefined);
};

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
  rootURI: string,
  options: ReferenceOptions,
  toolkit: FlattenToolkit,
  embedded: Set<string>,
): Promise<Element> => {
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
    const result = (dereferenced as unknown as ParseResultElement).get(0);
    const siblings = element.keys().filter((key) => key !== '$ref') as string[];
    rebaseMappings(result, siblings, toolkit);
    return result;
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
  normalizeEntryReferences(api, entryURI, toolkit);
  const groups = collectExternalReferences(api, entryURI, toolkit);
  // what is inside an external document is always resolved: the entry document is not
  // dereferenced, and a reference left in what is brought in would mean something else there
  const dereferenceOptions = mergeOptions(options, {
    parse: { mediaType: toolkit.mediaType },
    resolve: { resolvers: memoizeResolvers(options.resolve.resolvers), internal: true },
  });
  const rootURI = syntheticRootURI(
    entryURI,
    new Set([...groups.values()].map(([{ uri }]) => url.stripHash(uri))),
  );
  const dereferenceOne = (element: ObjectElement) =>
    dereferenceReference(
      element,
      parseResult,
      entryURI,
      rootURI,
      dereferenceOptions,
      toolkit,
      embedded,
    );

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
    dereferencedGroups.push({ tree: dereferenced, template: element, uri });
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
