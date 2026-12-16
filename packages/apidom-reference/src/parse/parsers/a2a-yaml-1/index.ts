import { pick } from 'ramda';
import { ParseResultElement } from '@swagger-api/apidom-core';
import {
  parse,
  mediaTypes as A2A1YamlMediaTypes,
  detect,
} from '@swagger-api/apidom-parser-adapter-a2a-yaml-1';

import ParserError from '../../../errors/ParserError.ts';
import Parser, { ParserOptions } from '../Parser.ts';
import File from '../../../File.ts';

export type { default as Parser, ParserOptions } from '../Parser.ts';
export type { default as File, FileOptions } from '../../../File.ts';

/**
 * @public
 */
export interface A2AYAML1ParserOptions extends Omit<ParserOptions, 'name'> {
  /**
   * Maximum number of YAML AST nodes that alias expansion may add to a document;
   * `-1` disables the limit. Defaults to 10 000.
   */
  readonly maxAliasExpansion?: number;
}

/**
 * @public
 */
class A2AYAML1Parser extends Parser {
  public refractorOpts!: object;

  /**
   * Maximum number of YAML AST nodes that alias expansion may add to a document;
   * `-1` disables the limit. Defaults to 10 000.
   */
  public maxAliasExpansion?: number;

  constructor(options?: A2AYAML1ParserOptions) {
    const {
      fileExtensions = [],
      maxAliasExpansion,
      mediaTypes = A2A1YamlMediaTypes,
      ...rest
    } = options ?? {};

    super({ ...rest, name: 'a2a-yaml-1', fileExtensions, mediaTypes });
    this.maxAliasExpansion = maxAliasExpansion;
  }

  async canParse(file: File): Promise<boolean> {
    const hasSupportedFileExtension =
      this.fileExtensions.length === 0 ? true : this.fileExtensions.includes(file.extension);
    const hasSupportedMediaType = this.mediaTypes.includes(file.mediaType);

    if (!hasSupportedFileExtension) return false;
    if (hasSupportedMediaType) return true;
    if (!hasSupportedMediaType) {
      return detect(file.toString());
    }
    return false;
  }

  async parse(file: File): Promise<ParseResultElement> {
    const source = file.toString();

    try {
      const parserOpts = pick(['sourceMap', 'maxAliasExpansion', 'refractorOpts'], this);
      return await parse(source, parserOpts);
    } catch (error: unknown) {
      throw new ParserError(`Error parsing "${file.uri}"`, { cause: error });
    }
  }
}

export default A2AYAML1Parser;
