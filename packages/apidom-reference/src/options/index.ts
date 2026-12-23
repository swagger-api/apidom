import { identity } from 'ramda';
import { RefElement } from 'minim';

import type Parser from '../parse/parsers/Parser.ts';
import type Resolver from '../resolve/resolvers/Resolver.ts';
import type ResolveStrategy from '../resolve/strategies/ResolveStrategy.ts';
import type DereferenceStrategy from '../dereference/strategies/DereferenceStrategy.ts';
import type ReferenceSet from '../ReferenceSet.ts';
import type BundleStrategy from '../bundle/strategies/BundleStrategy.ts';
import type FlattenStrategy from '../flatten/strategies/FlattenStrategy.ts';

/**
 * @public
 */
export interface ReferenceParseOptions {
  mediaType: string;
  parsers: Array<Parser>;
  parserOpts: Record<string, any>;
}

/**
 * @public
 */
export interface ReferenceResolveOptions {
  baseURI: string;
  resolvers: Array<Resolver>;
  resolverOpts: Record<string, any>;
  strategies: Array<ResolveStrategy>;
  strategyOpts: Record<string, any>;
  internal: boolean;
  external: boolean;
  maxDepth: number;
}

/**
 * @public
 */
export interface ReferenceDereferenceOptions {
  strategies: Array<DereferenceStrategy>;
  strategyOpts: Record<string, any>;
  refSet: null | ReferenceSet;
  maxDepth: number;
  circular: 'ignore' | 'replace' | 'error';
  circularReplacer: (ref: RefElement) => unknown;
  immutable: boolean;
  dereferenceOpts: Record<string, any>;
}

/**
 * @public
 */
export interface ReferenceBundleOptions {
  strategies: Array<BundleStrategy>;
  refSet: null | ReferenceSet;
  maxDepth: number;
}

/**
 * @public
 */
export interface FlattenStrategyOpts {
  readonly skipMatches?: boolean;
  readonly flattenComposedSchemas?: boolean;
}

/**
 * @public
 */
export interface ReferenceFlattenOptions {
  strategies: Array<FlattenStrategy>;
  strategyOpts: FlattenStrategyOpts;
}

/**
 * @public
 */
export interface ReferenceOptions {
  readonly parse: ReferenceParseOptions;
  readonly resolve: ReferenceResolveOptions;
  readonly dereference: ReferenceDereferenceOptions;
  readonly bundle: ReferenceBundleOptions;
  /**
   * Used only by `flatten` / `flattenApiDOM`; leaving it out changes nothing.
   */
  readonly flatten?: ReferenceFlattenOptions;
}

/**
 * @public
 */
const defaultOptions: ReferenceOptions & { readonly flatten: ReferenceFlattenOptions } = {
  parse: {
    /**
     * This is media type that will be used to parse the input.
     */
    mediaType: 'text/plain',

    /**
     * Determines how different types of files will be parsed.
     *
     * You can add additional parsers of your own, replace an existing one with
     * your own implementation, or remove any resolver by removing it from the list.
     * It's recommended to keep the order of parser from most specific ones to most generic ones.
     */
    parsers: [],

    /**
     * These options are merged with parser plugin instance before the plugin is run.
     */
    parserOpts: {},
  },
  resolve: {
    /**
     * baseURI serves as a base for all relative URL found in ApiDOM references.
     */
    baseURI: '',
    /**
     * Determines how References will be resolved.
     *
     * You can add additional resolvers of your own, replace an existing one with
     * your own implementation, or remove any resolver by removing it from the list.
     */
    resolvers: [],
    /**
     * These options are merged with resolver plugin instance before the plugin is run.
     */
    resolverOpts: {},
    /**
     * Determines strategies how References are identified and processed by resolvers.
     * Strategy is determined by media type.
     *
     * You can add additional resolver strategies of your own, replace an existing one with
     * your own implementation, or remove any resolve strategy by removing it from the list.
     */
    strategies: [],
    /**
     * These options are available in resolver strategy `canResolve` and `resolve` methods.
     */
    strategyOpts: {},
    /**
     * Determines whether internal references will be resolved.
     * If disabled, references are left as they are when both the document containing them and
     * their target are the entry document. References written in other documents are still
     * resolved; circular ones which cannot be inlined are rewritten to a resolvable URI.
     */
    internal: true,
    /**
     * Determines whether external references will be resolved.
     * If this option is disabled, then none of above resolvers will be called.
     * Instead, external references will simply be ignored.
     */
    external: true,
    /**
     * Determines the maximum depth of resolve algorithms.
     * By default, there is no limit.
     *
     * This option tracks the depth of the file tree not the depth of the dereference path.
     *
     * It can be set to any positive integer number or zero (0).
     *
     * The resolver should throw MaximumResolverDepthError if resolution depth
     * is exceeded by this option.
     */
    maxDepth: +Infinity,
  },
  dereference: {
    /**
     * Determines strategies how ApiDOM is dereferenced.
     * Strategy is determined by media type or by inspecting ApiDOM to be dereferenced.
     *
     * You can add additional dereference strategies of your own, replace an existing one with
     * your own implementation, or remove any dereference strategy by removing it from the list.
     */
    strategies: [],
    /**
     * These options are available in dereference strategy `canDereference` and `dereference` methods.
     */
    strategyOpts: {},
    /**
     * This option accepts an instance of pre-computed ReferenceSet.
     * If provided it will speed up the dereferencing significantly as the external
     * resolution doesn't need to happen anymore.
     */
    refSet: null,
    /**
     * Determines the maximum depth of dereferencing.
     * By default, there is no limit.
     *
     * The maxDepth represents a number of references that needed to be followed
     * before the eventual value was reached.
     *
     * It can be set to any positive integer number or zero (0).
     *
     * The dereferencing should throw MaximumDereferenceDepthError if dereferencing depth
     * is exceeded by this option.
     */
    maxDepth: +Infinity,
    /**
     * Determines how circular references are handled.
     *
     * "ignore" - circular reference are allowed
     * "replace" - circular references are not allowed and are translated to RefElement
     * "error" - circular references are not allowed and will throw an error
     */
    circular: 'ignore',
    /**
     * This function is used to replace circular references when `circular` option is set to "replace".
     * By default, it's an identity function. It means that circular references are replaced with RefElement.
     */
    circularReplacer: identity,
    /**
     * Determines whether the dereferencing process will be immutable.
     * By default, the dereferencing process is immutable, which means that the original
     * ApiDOM passed to the dereference process is NOT modified.
     *
     * true - the dereferencing process will be immutable (deep cloning of ApiDOM is involved)
     * false - the dereferencing process will be mutable
     */
    immutable: true,
    /**
     * These options are available in dereference strategy visitors.
     */
    dereferenceOpts: {},
  },
  bundle: {
    /**
     * Determines strategies how ApiDOM is bundled.
     * Strategy is determined by media type or by inspecting ApiDOM to be bundled.
     *
     * You can add additional bundle strategies of your own, replace an existing one with
     * your own implementation, or remove any bundle strategy by removing it from the list.
     */
    strategies: [],
    /**
     * This option accepts an instance of pre-computed ReferenceSet.
     * If provided it will speed up the bundling significantly as the external
     * resolution doesn't need to happen anymore.
     */
    refSet: null,
    /**
     * Determines the maximum depth of bundling.
     * By default, there is no limit.
     *
     * The maxDepth represents a number of references that needed to be followed
     * before the eventual value was reached.
     *
     * It can be set to any positive integer number or zero (0).
     *
     * The bundling should throw MaximumBundleDepthError if bundling depth
     * is exceeded by this option.
     */
    maxDepth: +Infinity,
  },
  flatten: {
    /**
     * Determines strategies how ApiDOM is flattened.
     * Strategy is determined by media type or by inspecting ApiDOM to be flattened.
     *
     * You can add additional flatten strategies of your own, replace an existing one with
     * your own implementation, or remove any flatten strategy by removing it from the list.
     */
    strategies: [],
    /**
     * Options of the flatten transformation:
     *
     * skipMatches - extract every inline schema on its own, even when an identical one was already extracted
     * flattenComposedSchemas - also extract inline allOf/anyOf/oneOf members (OpenAPI 3.x)
     */
    strategyOpts: {},
  },
};

export default defaultOptions;
